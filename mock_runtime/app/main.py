import asyncio
import json
import os
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response


def load_config() -> dict[str, Any]:
    raw = os.environ.get("MOCK_CONFIG_JSON", "{\"endpoints\": []}")
    return json.loads(raw)


config = load_config()
app = FastAPI(title="API Sandbox Mock Runtime", docs_url=None, redoc_url=None)


def match_endpoint(method: str, path: str) -> tuple[dict[str, Any] | None, dict[str, str]]:
    segments = path[1:].split("/")
    best_endpoint = None
    best_priority: tuple[bool, ...] = ()
    best_parameters: dict[str, str] = {}

    for endpoint in config.get("endpoints", []):
        if not endpoint.get("enabled", True) or endpoint["method"].upper() != method:
            continue
        names = endpoint.get("path_parameters", [])
        if not names:
            if endpoint["path"] == path:
                return endpoint, {}
            continue
        if len(names) != len(segments):
            continue

        pattern = endpoint["path"][1:].split("/")
        if not all(
            segment == literal if name is None else segment != ""
            for segment, literal, name in zip(segments, pattern, names, strict=True)
        ):
            continue
        priority = tuple(name is None for name in names)
        if priority > best_priority:
            best_priority = priority
            best_endpoint = endpoint
            best_parameters = {
                name: value for name, value in zip(names, segments, strict=True) if name is not None
            }

    return best_endpoint, best_parameters


def condition_matches(condition: dict[str, str], request: Request, parameters: dict[str, str]) -> bool:
    source, name, value = condition["source"], condition["name"], condition["value"]
    if source == "path":
        return parameters.get(name) == value
    if source == "query":
        return value in request.query_params.getlist(name)
    return value in request.headers.getlist(name)


@app.get("/_internal/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.api_route(
    "/{path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
)
async def handle_request(request: Request, path: str) -> Response:
    endpoint, parameters = match_endpoint(request.method.upper(), request.scope["path"])
    if endpoint is None:
        return JSONResponse(
            status_code=404,
            content={"detail": "Mock endpoint not found"},
        )

    response = next(
        (variant for variant in endpoint.get("response_variants", [])
         if all(condition_matches(condition, request, parameters) for condition in variant["conditions"])),
        endpoint,
    )
    delay_ms = min(config.get("default_delay_ms", 0) + response.get("delay_ms", 0), 60_000)
    if delay_ms:
        await asyncio.sleep(delay_ms / 1000)

    headers = {key.lower(): value for key, value in config.get("default_response_headers", {}).items()}
    headers.update({key.lower(): value for key, value in (response.get("response_headers") or {}).items()})
    status_code = response.get("status_code", 200)
    if status_code in {204, 205, 304}:
        return Response(status_code=status_code, headers=headers)
    return JSONResponse(
        status_code=status_code,
        content=response.get("response_body"),
        headers=headers,
    )
