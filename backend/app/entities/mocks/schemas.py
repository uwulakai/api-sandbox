from datetime import datetime
import json
import re
from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, JsonValue, field_validator, model_validator

from app.core.types import MockDesiredStatus, MockRuntimeStatus


def normalize_path(value: str) -> str:
    if not value.startswith("/"):
        value = f"/{value}"
    if len(value) > 1:
        value = value.rstrip("/")
    return value or "/"


header_name = re.compile(r"[!#$%&'*+.^_`|~0-9A-Za-z-]+")
forbidden_response_headers = {
    "connection", "content-encoding", "content-length", "keep-alive", "proxy-authenticate",
    "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade",
}


def validate_response_headers(headers: dict[str, str]) -> dict[str, str]:
    names: set[str] = set()
    for name, value in headers.items():
        key = name.lower()
        if not header_name.fullmatch(name) or key in forbidden_response_headers:
            raise ValueError("Unsupported response header name")
        if key in names:
            raise ValueError("Response header names must be unique ignoring case")
        if value != value.strip(" \t") or any(
            char != "\t" and (ord(char) < 32 or ord(char) == 127 or ord(char) > 255)
            for char in value
        ):
            raise ValueError("Invalid response header value")
        names.add(key)
    return headers


ResponseHeaders = Annotated[dict[str, str], AfterValidator(validate_response_headers)]
PathType = Literal["exact", "parameterized"]


class MockResponseDefaults(BaseModel):
    default_response_headers: ResponseHeaders = Field(default_factory=dict)
    default_delay_ms: int = Field(default=0, ge=0, le=60_000)


class MockCreate(MockResponseDefaults):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    desired_status: MockDesiredStatus = MockDesiredStatus.RUNNING


class MockUpdate(MockResponseDefaults):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    desired_status: MockDesiredStatus | None = None


class MockPublic(MockResponseDefaults):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    description: str | None
    desired_status: MockDesiredStatus
    runtime_status: MockRuntimeStatus
    deletion_requested: bool
    config_version: int
    public_url: str
    last_error: str | None
    created_at: datetime
    updated_at: datetime


class EndpointMetadata(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    description: str | None = Field(default=None, max_length=500)


class RequestCondition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: Literal["path", "query", "header"]
    name: str = Field(min_length=1, max_length=256)
    value: str = Field(max_length=2048)

    @model_validator(mode="after")
    def validate_header_name(self) -> "RequestCondition":
        if self.source == "header" and not header_name.fullmatch(self.name):
            raise ValueError("Invalid request header name")
        return self


class ResponseVariant(BaseModel):
    model_config = ConfigDict(extra="forbid")

    conditions: list[RequestCondition] = Field(min_length=1, max_length=10)
    status_code: int = Field(default=200, ge=200, le=599)
    response_headers: ResponseHeaders = Field(default_factory=dict)
    response_body: JsonValue = Field(default_factory=dict)
    delay_ms: int = Field(default=0, ge=0, le=60_000)

    @field_validator("response_body")
    @classmethod
    def validate_json_body(cls, body: JsonValue) -> JsonValue:
        json.dumps(body, allow_nan=False, ensure_ascii=False).encode("utf-8")
        return body


class EndpointCreate(EndpointMetadata):
    method: str = Field(min_length=1, max_length=10)
    path: str = Field(min_length=1, max_length=2048)
    path_type: PathType = "exact"
    status_code: int = Field(default=200, ge=100, le=599)
    response_headers: dict[str, str] = Field(default_factory=dict)
    response_body: Any = Field(default_factory=dict)
    delay_ms: int = Field(default=0, ge=0, le=60_000)
    response_variants: list[ResponseVariant] = Field(default_factory=list, max_length=10)
    enabled: bool = True

    @field_validator("method")
    @classmethod
    def validate_method(cls, value: str) -> str:
        value = value.upper()
        allowed = {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}
        if value not in allowed:
            raise ValueError("Unsupported HTTP method")
        return value

    @field_validator("path")
    @classmethod
    def validate_path(cls, value: str) -> str:
        return normalize_path(value)


class EndpointUpdate(EndpointCreate):
    method: str = Field(default="GET", min_length=1, max_length=10)
    path: str = Field(default="/", min_length=1, max_length=2048)


class EndpointPublic(EndpointMetadata):
    model_config = ConfigDict(from_attributes=True)

    id: str
    mock_id: str
    method: str
    path: str
    path_type: PathType
    status_code: int
    response_headers: dict[str, str]
    response_body: Any
    delay_ms: int
    response_variants: list[ResponseVariant]
    enabled: bool
