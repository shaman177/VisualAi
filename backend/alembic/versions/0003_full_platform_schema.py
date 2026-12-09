"""Expand schema for multi-role RBAC, 3D explode vectors, telemetry, work orders, and RAG

Revision ID: 0003_full_platform_schema
Revises: 0002_plant_asset_documents
Create Date: 2026-12-09 00:00:00.000000
"""

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0003_full_platform_schema"
down_revision: Union[str, None] = "0002_plant_asset_documents"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    has_pgvector = False

    if is_pg:
        avail = bind.execute(
            sa.text("SELECT 1 FROM pg_available_extensions WHERE name = 'vector'")
        ).first()
        if avail is not None:
            op.execute("CREATE EXTENSION IF NOT EXISTS vector")
            has_pgvector = True

    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.add_column(sa.Column("plant_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_users_plant_id", "plants", ["plant_id"], ["id"], ondelete="SET NULL"
        )
        batch_op.create_index("ix_users_plant_id", ["plant_id"], unique=False)

    with op.batch_alter_table("asset_types", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("source_type", sa.String(length=32), nullable=False, server_default="CAD_STEP")
        )
        batch_op.add_column(sa.Column("model_url", sa.String(length=255), nullable=True))
        batch_op.add_column(sa.Column("manifest_json", sa.JSON(), nullable=True))

    with op.batch_alter_table("type_parts", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("explode_vector", sa.JSON(), nullable=False, server_default="[0.0, 0.0, 0.0]")
        )

    with op.batch_alter_table("assets", schema=None) as batch_op:
        batch_op.add_column(sa.Column("telemetry_stream_id", sa.String(length=120), nullable=True))

    with op.batch_alter_table("documents", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("status", sa.String(length=24), nullable=False, server_default="ready")
        )
        batch_op.add_column(sa.Column("error_message", sa.Text(), nullable=True))
        batch_op.add_column(
            sa.Column("revision", sa.String(length=32), nullable=False, server_default="1.0")
        )
        batch_op.add_column(
            sa.Column("approval_status", sa.String(length=24), nullable=False, server_default="approved")
        )
        batch_op.add_column(
            sa.Column("provenance", sa.String(length=24), nullable=False, server_default="real_public")
        )

    with op.batch_alter_table("audit_log", schema=None) as batch_op:
        batch_op.add_column(sa.Column("plant_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("details_json", sa.JSON(), nullable=True))
        batch_op.create_foreign_key(
            "fk_audit_log_plant_id", "plants", ["plant_id"], ["id"], ondelete="SET NULL"
        )
        batch_op.create_index("ix_audit_log_plant_id", ["plant_id"], unique=False)

    if is_pg and has_pgvector:
        from pgvector.sqlalchemy import Vector
        from sqlalchemy.dialects.postgresql import TSVECTOR

        embedding_col_type = Vector(768)
        tsv_col_type = TSVECTOR()
    elif is_pg:
        from sqlalchemy.dialects.postgresql import TSVECTOR

        embedding_col_type = sa.JSON()
        tsv_col_type = TSVECTOR()
    else:
        embedding_col_type = sa.JSON()
        tsv_col_type = sa.Text()

    op.create_table(
        "doc_chunks",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("document_id", sa.Integer(), nullable=False),
        sa.Column("chunk_index", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("chunk_text", sa.Text(), nullable=False),
        sa.Column("page", sa.Integer(), nullable=True),
        sa.Column("section", sa.String(length=255), nullable=True),
        sa.Column("embedding", embedding_col_type, nullable=True),
        sa.Column("embedding_model", sa.String(length=120), nullable=True),
        sa.Column("embedding_dim", sa.Integer(), nullable=True),
        sa.Column("search_tsv", tsv_col_type, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["document_id"], ["documents.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_doc_chunks_document_id", "doc_chunks", ["document_id"], unique=False)
    if is_pg and has_pgvector:
        op.execute(
            "CREATE INDEX ix_doc_chunks_embedding_hnsw ON doc_chunks "
            "USING hnsw (embedding vector_cosine_ops)"
        )
    if is_pg:
        op.execute(
            "CREATE INDEX ix_doc_chunks_search_tsv_gin ON doc_chunks USING gin (search_tsv)"
        )

    op.create_table(
        "telemetry_streams",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("asset_id", sa.Integer(), nullable=False),
        sa.Column("source_name", sa.String(length=160), nullable=False),
        sa.Column("source_type", sa.String(length=32), nullable=False, server_default="simulated"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("cursor_index", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["asset_id"], ["assets.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("asset_id"),
    )
    op.create_index("ix_telemetry_streams_asset_id", "telemetry_streams", ["asset_id"], unique=True)

    op.create_table(
        "telemetry_points",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("stream_id", sa.Integer(), nullable=False),
        sa.Column("asset_id", sa.Integer(), nullable=False),
        sa.Column("ts", sa.DateTime(timezone=True), nullable=False),
        sa.Column("metrics_json", sa.JSON(), nullable=False),
        sa.Column("is_injected", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["asset_id"], ["assets.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["stream_id"], ["telemetry_streams.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_telemetry_points_stream_id", "telemetry_points", ["stream_id"], unique=False)
    op.create_index("ix_telemetry_points_asset_id", "telemetry_points", ["asset_id"], unique=False)
    op.create_index("ix_telemetry_points_ts", "telemetry_points", ["ts"], unique=False)

    op.create_table(
        "alerts",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("org_id", sa.Integer(), nullable=False),
        sa.Column("plant_id", sa.Integer(), nullable=False),
        sa.Column("asset_id", sa.Integer(), nullable=False),
        sa.Column("type_part_id", sa.Integer(), nullable=True),
        sa.Column("rule_id", sa.Integer(), nullable=True),
        sa.Column("tier", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="OPEN"),
        sa.Column("title", sa.String(length=240), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("metrics_snapshot", sa.JSON(), nullable=True),
        sa.Column("acknowledged_by", sa.Integer(), nullable=True),
        sa.Column("acknowledged_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["acknowledged_by"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["asset_id"], ["assets.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["org_id"], ["organizations.id"]),
        sa.ForeignKeyConstraint(["plant_id"], ["plants.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["rule_id"], ["rules.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["type_part_id"], ["type_parts.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_alerts_org_id", "alerts", ["org_id"], unique=False)
    op.create_index("ix_alerts_plant_id", "alerts", ["plant_id"], unique=False)
    op.create_index("ix_alerts_asset_id", "alerts", ["asset_id"], unique=False)
    op.create_index("ix_alerts_type_part_id", "alerts", ["type_part_id"], unique=False)
    op.create_index("ix_alerts_rule_id", "alerts", ["rule_id"], unique=False)
    op.create_index("ix_alerts_created_at", "alerts", ["created_at"], unique=False)

    op.create_table(
        "work_orders",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("org_id", sa.Integer(), nullable=False),
        sa.Column("plant_id", sa.Integer(), nullable=False),
        sa.Column("asset_id", sa.Integer(), nullable=False),
        sa.Column("type_part_id", sa.Integer(), nullable=True),
        sa.Column("rule_id", sa.Integer(), nullable=True),
        sa.Column("alert_id", sa.Integer(), nullable=True),
        sa.Column("tier", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="OPEN"),
        sa.Column("title", sa.String(length=240), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("sla_deadline", sa.DateTime(timezone=True), nullable=True),
        sa.Column("auto_approve_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("assigned_tech_id", sa.Integer(), nullable=True),
        sa.Column("approved_by", sa.Integer(), nullable=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("closed_by", sa.Integer(), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("hold_reason", sa.Text(), nullable=True),
        sa.Column("evidence_urls", sa.JSON(), nullable=False),
        sa.Column("repair_notes", sa.Text(), nullable=True),
        sa.Column("ai_summary", sa.Text(), nullable=True),
        sa.Column("ai_compliance_summary", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["alert_id"], ["alerts.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["approved_by"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["asset_id"], ["assets.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["assigned_tech_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["closed_by"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["org_id"], ["organizations.id"]),
        sa.ForeignKeyConstraint(["plant_id"], ["plants.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["rule_id"], ["rules.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["type_part_id"], ["type_parts.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_work_orders_org_id", "work_orders", ["org_id"], unique=False)
    op.create_index("ix_work_orders_plant_id", "work_orders", ["plant_id"], unique=False)
    op.create_index("ix_work_orders_asset_id", "work_orders", ["asset_id"], unique=False)
    op.create_index("ix_work_orders_type_part_id", "work_orders", ["type_part_id"], unique=False)
    op.create_index("ix_work_orders_rule_id", "work_orders", ["rule_id"], unique=False)
    op.create_index("ix_work_orders_alert_id", "work_orders", ["alert_id"], unique=False)
    op.create_index("ix_work_orders_status", "work_orders", ["status"], unique=False)
    op.create_index("ix_work_orders_assigned_tech_id", "work_orders", ["assigned_tech_id"], unique=False)
    op.create_index("ix_work_orders_created_at", "work_orders", ["created_at"], unique=False)


def downgrade() -> None:
    op.drop_table("work_orders")
    op.drop_table("alerts")
    op.drop_table("telemetry_points")
    op.drop_table("telemetry_streams")
    op.drop_table("doc_chunks")

    with op.batch_alter_table("audit_log", schema=None) as batch_op:
        batch_op.drop_index("ix_audit_log_plant_id")
        batch_op.drop_constraint("fk_audit_log_plant_id", type_="foreignkey")
        batch_op.drop_column("details_json")
        batch_op.drop_column("plant_id")

    with op.batch_alter_table("documents", schema=None) as batch_op:
        batch_op.drop_column("provenance")
        batch_op.drop_column("approval_status")
        batch_op.drop_column("revision")
        batch_op.drop_column("error_message")
        batch_op.drop_column("status")

    with op.batch_alter_table("assets", schema=None) as batch_op:
        batch_op.drop_column("telemetry_stream_id")

    with op.batch_alter_table("type_parts", schema=None) as batch_op:
        batch_op.drop_column("explode_vector")

    with op.batch_alter_table("asset_types", schema=None) as batch_op:
        batch_op.drop_column("manifest_json")
        batch_op.drop_column("model_url")
        batch_op.drop_column("source_type")

    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.drop_index("ix_users_plant_id")
        batch_op.drop_constraint("fk_users_plant_id", type_="foreignkey")
        batch_op.drop_column("plant_id")
