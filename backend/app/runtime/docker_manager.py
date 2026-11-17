import json
import logging
import time

import docker
from docker.models.containers import Container

from app.config import settings
from app.entities.models import Mock, MockEndpoint
from app.entities.mocks.paths import parse_path_parameters


logger = logging.getLogger("api_sandbox.runtime_worker.docker")


class DockerRuntimeManager:
    """Platform-owned Docker lifecycle adapter for Mock containers."""

    def __init__(self) -> None:
        self.client = docker.from_env()

    @staticmethod
    def container_name(mock: Mock) -> str:
        return f"api-sandbox-mock-{mock.id}"

    @staticmethod
    def labels(mock: Mock) -> dict[str, str]:
        return {
            "com.api-sandbox.managed": "true",
            "com.api-sandbox.mock-id": mock.id,
            "com.api-sandbox.owner-id": str(mock.owner_id),
            "com.api-sandbox.config-version": str(mock.config_version),
        }

    @staticmethod
    def config_payload(mock: Mock, endpoints: list[MockEndpoint]) -> str:
        return json.dumps(
            {
                "mock_id": mock.id,
                "config_version": mock.config_version,
                "default_response_headers": mock.default_response_headers,
                "default_delay_ms": mock.default_delay_ms,
                "endpoints": [
                    {
                        "method": endpoint.method,
                        "path": endpoint.path,
                        "path_parameters": (
                            parse_path_parameters(endpoint.path) if endpoint.path_type == "parameterized" else []
                        ),
                        "status_code": endpoint.status_code,
                        "response_headers": endpoint.response_headers,
                        "response_body": endpoint.response_body,
                        "delay_ms": endpoint.delay_ms,
                        "response_variants": endpoint.response_variants,
                        "enabled": endpoint.enabled,
                    }
                    for endpoint in endpoints
                ],
            },
            ensure_ascii=False,
        )

    def find(self, mock: Mock) -> Container | None:
        try:
            return self.client.containers.get(self.container_name(mock))
        except docker.errors.NotFound:
            return None

    def list_managed(self) -> list[Container]:
        return self.client.containers.list(
            all=True,
            filters={"label": "com.api-sandbox.managed=true"},
        )

    def remove_container(self, container: Container) -> None:
        try:
            container.reload()
        except docker.errors.NotFound:
            return

        logger.info("Removing managed mock container: container_id=%s", container.id)
        try:
            container.stop(timeout=10)
        except docker.errors.APIError:
            logger.warning("Container stop failed; forcing removal: container_id=%s", container.id)
        try:
            container.remove(force=True)
        except docker.errors.NotFound:
            pass

    def stop_and_remove(self, mock: Mock) -> None:
        container = self.find(mock)
        if container is None:
            return
        logger.info("Removing existing mock container: mock_id=%s container_id=%s", mock.id, container.id)
        self.remove_container(container)

    def create(self, mock: Mock, endpoints: list[MockEndpoint]) -> Container:
        logger.info(
            "Creating mock container: mock_id=%s image=%s network=%s endpoint_count=%s",
            mock.id,
            settings.mock_runtime_image,
            settings.mock_network_name,
            len(endpoints),
        )
        container = self.client.containers.run(
            settings.mock_runtime_image,
            detach=True,
            name=self.container_name(mock),
            network=settings.mock_network_name,
            environment={"MOCK_CONFIG_JSON": self.config_payload(mock, endpoints)},
            labels=self.labels(mock),
            read_only=True,
            cap_drop=["ALL"],
            security_opt=["no-new-privileges:true"],
            mem_limit=settings.mock_runtime_memory_limit,
            cpu_period=settings.mock_runtime_cpu_period,
            cpu_quota=settings.mock_runtime_cpu_quota,
            restart_policy={"Name": "unless-stopped"},
        )
        deadline = time.monotonic() + settings.mock_runtime_healthcheck_timeout_seconds
        while time.monotonic() < deadline:
            container.reload()
            health = container.attrs.get("State", {}).get("Health", {})
            if health.get("Status") == "healthy":
                logger.info(
                    "Mock container became healthy: mock_id=%s container_id=%s",
                    mock.id,
                    container.id,
                )
                return container
            if container.status in {"exited", "dead"}:
                raise RuntimeError(f"Mock container exited during startup: {container.status}")
            time.sleep(1)
        raise TimeoutError("Mock container healthcheck timed out")

    def reconcile(
        self,
        mock: Mock,
        endpoints: list[MockEndpoint],
    ) -> str | None:
        self.stop_and_remove(mock)
        if mock.desired_status.value == "stopped":
            return None
        container = self.create(mock, endpoints)
        return container.id
