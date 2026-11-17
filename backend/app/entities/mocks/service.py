from datetime import datetime, timezone
from hashlib import sha256
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.types import MockRuntimeStatus
from app.entities.models import Mock, MockEndpoint, User
from app.entities.mocks.paths import parse_path_parameters
from app.entities.mocks.schemas import EndpointCreate, EndpointUpdate, MockCreate, MockUpdate


def mock_public_url(mock_id: str) -> str:
    return f"{settings.mock_public_base_url.rstrip('/')}/{mock_id}"


async def get_owned_mock(session: AsyncSession, user: User, mock_id: str, *, for_update: bool = False) -> Mock:
    query = select(Mock).where(
        Mock.id == mock_id,
        Mock.owner_id == user.id,
        Mock.deletion_requested.is_(False),
    )
    mock = await session.scalar(query.with_for_update() if for_update else query)
    if mock is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Mock not found")
    return mock


def touch_mock(mock: Mock) -> None:
    mock.config_version += 1
    mock.runtime_status = MockRuntimeStatus.PENDING
    mock.last_error = None
    mock.updated_at = datetime.now(timezone.utc)


async def create_mock(session: AsyncSession, user: User, payload: MockCreate) -> Mock:
    mock = Mock(owner_id=user.id, **payload.model_dump())
    session.add(mock)
    await session.commit()
    await session.refresh(mock)
    return mock


async def update_mock(session: AsyncSession, mock: Mock, payload: MockUpdate) -> Mock:
    changes = payload.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(mock, field, value)
    if changes:
        touch_mock(mock)
    session.add(mock)
    await session.commit()
    await session.refresh(mock)
    return mock


async def create_endpoint(
    session: AsyncSession,
    mock: Mock,
    payload: EndpointCreate,
) -> MockEndpoint:
    values = payload.model_dump()
    signature = endpoint_path_signature(payload.path_type, payload.path, values["response_variants"])
    endpoint = MockEndpoint(mock_id=mock.id, path_signature=signature, **values)
    return await save_endpoint(session, mock, endpoint)


async def get_endpoint(session: AsyncSession, mock: Mock, endpoint_id: str) -> MockEndpoint:
    endpoint = await session.scalar(
        select(MockEndpoint).where(
            MockEndpoint.id == endpoint_id,
            MockEndpoint.mock_id == mock.id,
        )
    )
    if endpoint is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Endpoint not found")
    return endpoint


async def update_endpoint(
    session: AsyncSession,
    mock: Mock,
    endpoint: MockEndpoint,
    payload: EndpointUpdate,
) -> MockEndpoint:
    # Keep defaults inside each supplied variant, but update only fields sent at the top level.
    changes = payload.model_dump(include=payload.model_fields_set)
    endpoint.path_signature = endpoint_path_signature(
        changes.get("path_type", endpoint.path_type),
        changes.get("path", endpoint.path),
        changes.get("response_variants", endpoint.response_variants),
    )
    for field, value in changes.items():
        setattr(endpoint, field, value)
    return await save_endpoint(session, mock, endpoint)


def endpoint_path_signature(path_type: str, path: str, variants: list[dict[str, Any]]) -> str | None:
    try:
        parameters = parse_path_parameters(path) if path_type == "parameterized" else []
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    for variant in variants:
        for condition in variant["conditions"]:
            if condition["source"] == "path" and condition["name"] not in parameters:
                raise HTTPException(status_code=422, detail="A condition refers to an unknown path parameter")

    if not parameters:
        return None
    shape = "/".join(
        segment if parameter is None else ":"
        for segment, parameter in zip(path[1:].split("/"), parameters, strict=True)
    )
    return sha256(shape.encode("utf-8")).hexdigest()


async def save_endpoint(session: AsyncSession, mock: Mock, endpoint: MockEndpoint) -> MockEndpoint:
    touch_mock(mock)
    session.add(endpoint)
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        detail = str(exc.orig)
        if (
            "uq_mock_endpoint_path_signature" in detail
            or "uq_mock_endpoint_method_path" in detail
            or "UNIQUE constraint failed: mock_endpoints.mock_id, mock_endpoints.method, mock_endpoints.path" in detail
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An endpoint with the same method and path already exists",
            ) from exc
        raise
    await session.refresh(endpoint)
    return endpoint
