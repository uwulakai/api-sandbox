"""Add parameterized paths and conditional endpoint responses."""

from alembic import op
import sqlalchemy as sa


revision = "0003_endpoint_variants"
down_revision = "0002_verification_mock_defaults"


def upgrade() -> None:
    op.add_column("mock_endpoints", sa.Column("path_type", sa.String(16), nullable=False, server_default="exact"))
    op.add_column("mock_endpoints", sa.Column("path_signature", sa.String(64)))
    op.add_column("mock_endpoints", sa.Column("response_variants", sa.JSON(), nullable=False, server_default="[]"))
    op.create_index(
        "uq_mock_endpoint_path_signature", "mock_endpoints", ["mock_id", "method", "path_signature"], unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_mock_endpoint_path_signature", table_name="mock_endpoints")
    op.drop_column("mock_endpoints", "response_variants")
    op.drop_column("mock_endpoints", "path_signature")
    op.drop_column("mock_endpoints", "path_type")
