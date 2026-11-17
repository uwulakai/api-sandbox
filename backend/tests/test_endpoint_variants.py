import json
from pathlib import Path

from httpx import ASGITransport, AsyncClient

from app.entities.models import Mock, MockEndpoint
from app.runtime.docker_manager import DockerRuntimeManager


async def test_conditional_endpoint_from_management_api_to_public_gateway(client, register_verified, monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2]))
    from mock_gateway.app import main as gateway
    from mock_runtime.app import main as runtime

    auth = await register_verified("owner@example.com")
    mock_body = {"name": "Orders", "default_response_headers": {"X-Mock": "default"}}
    mock = await client.post("/api/v1/mocks", headers=auth, json=mock_body)
    assert mock.status_code == 201
    mock_id = mock.json()["id"]
    endpoints_url = f"/api/v1/mocks/{mock_id}/endpoints"

    parameterized = {
        "method": "GET", "path": "/orders/:id", "path_type": "parameterized",
        "response_body": {"state": "ok"}, "response_headers": {"X-Default-Response": "true"},
    }
    created = await client.post(endpoints_url, headers=auth, json=parameterized)
    assert created.status_code == 201
    assert created.json()["response_variants"] == []
    endpoint_url = f"{endpoints_url}/{created.json()['id']}"

    by_id = {"source": "path", "name": "id", "value": "42?special"}
    variants = [
        {"conditions": [
            by_id,
            {"source": "query", "name": "simulate", "value": "service down"},
            {"source": "header", "name": "X-Test-Mode", "value": "enabled"},
        ], "status_code": 503, "response_headers": {"x-mock": "conditional"}},
        {"conditions": [by_id], "status_code": 204, "response_body": {"omitted": True}},
    ]
    updated = await client.patch(endpoint_url, headers=auth, json={"response_variants": variants})
    assert updated.status_code == 200
    assert updated.json()["response_variants"][0]["response_body"] == {}
    assert updated.json()["path_type"] == "parameterized"

    for path, body, path_type in [
        ("/orders/latest", {"state": "latest"}, "exact"),
        ("/orders/:literal", {"state": "literal"}, "exact"),
        ("/orders/:id/details", {"state": "details"}, "parameterized"),
        ("/orders/current/:section", {"state": "current"}, "parameterized"),
    ]:
        route = await client.post(endpoints_url, headers=auth, json={
            "method": "GET", "path": path, "path_type": path_type, "response_body": body,
        })
        assert route.status_code == 201 and route.json()["path_type"] == path_type

    equivalent = await client.post(endpoints_url, headers=auth, json={**parameterized, "path": "/orders/:order_id"})
    assert equivalent.status_code == 409
    conflict = await client.patch(endpoint_url, headers=auth, json={
        "path": "/orders/:other/details", "response_variants": [],
    })
    assert conflict.status_code == 409
    broken_rule = await client.patch(endpoint_url, headers=auth, json={"path": "/orders/:order_id"})
    assert broken_rule.status_code == 422
    assert (await client.patch(endpoint_url, headers=auth, json={"response_variants": None})).status_code == 422
    assert (await client.post(endpoints_url, headers=auth, json={**parameterized, "path": "/:id/:id"})).status_code == 422

    routes = await client.get(endpoints_url, headers=auth)
    assert routes.status_code == 200
    config = DockerRuntimeManager.config_payload(
        Mock(id=mock_id, owner_id=1, **mock_body),
        [MockEndpoint(**data) for data in routes.json()],
    )
    monkeypatch.setattr(runtime, "config", json.loads(config))

    async with (
        AsyncClient(transport=ASGITransport(app=runtime.app)) as upstream,
        AsyncClient(transport=ASGITransport(app=gateway.app), base_url="http://gateway") as public,
    ):
        monkeypatch.setattr(gateway.app.state, "http_client", upstream, raising=False)
        base = f"/{mock_id}/orders"
        special = f"{base}/42%3Fspecial"
        assert (await public.get(f"{base}/latest")).json() == {"state": "latest"}
        assert (await public.get(f"{base}/:literal")).json() == {"state": "literal"}
        assert (await public.get(f"{base}/current/details")).json() == {"state": "current"}
        assert (await public.get(f"{base}/")).status_code == 404
        assert (await public.post(special)).status_code == 404

        fallback = await public.get(f"{base}/123")
        assert fallback.json() == {"state": "ok"} and fallback.headers["x-mock"] == "default"
        assert fallback.headers["x-default-response"] == "true"
        url = f"{special}?simulate=other&simulate=service+down"
        response = await public.get(url, headers=[("x-test-mode", "other"), ("x-test-mode", "enabled")])
        assert response.status_code == 503 and response.json() == {}
        assert response.headers["x-mock"] == "conditional"
        assert "x-default-response" not in response.headers
        partial = await public.get(url)
        assert partial.status_code == 204 and partial.content == b""

    cleared = await client.patch(endpoint_url, headers=auth, json={"response_variants": []})
    assert cleared.status_code == 200 and cleared.json()["response_variants"] == []
    converted = await client.patch(endpoint_url, headers=auth, json={"path_type": "exact"})
    assert converted.status_code == 200 and converted.json()["path_type"] == "exact"
    recreated = await client.post(endpoints_url, headers=auth, json={**parameterized, "path": "/orders/:order_id"})
    assert recreated.status_code == 201
