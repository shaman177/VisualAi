"""Add plant_id and asset_id scopes to documents

Revision ID: 0002_plant_asset_documents
Revises: 0001_initial
Create Date: 2026-12-07 22:20:00.000000
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0002_plant_asset_documents"
down_revision: Union[str, None] = "0001_initial"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("documents", schema=None) as batch_op:
        batch_op.alter_column("asset_type_id", existing_type=sa.Integer(), nullable=True)
        batch_op.add_column(sa.Column("plant_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("asset_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_documents_plant_id", "plants", ["plant_id"], ["id"], ondelete="CASCADE"
        )
        batch_op.create_foreign_key(
            "fk_documents_asset_id", "assets", ["asset_id"], ["id"], ondelete="CASCADE"
        )
        batch_op.create_index("ix_documents_plant_id", ["plant_id"], unique=False)
        batch_op.create_index("ix_documents_asset_id", ["asset_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("documents", schema=None) as batch_op:
        batch_op.drop_index("ix_documents_asset_id")
        batch_op.drop_index("ix_documents_plant_id")
        batch_op.drop_constraint("fk_documents_asset_id", type_="foreignkey")
        batch_op.drop_constraint("fk_documents_plant_id", type_="foreignkey")
        batch_op.drop_column("asset_id")
        batch_op.drop_column("plant_id")
        batch_op.alter_column("asset_type_id", existing_type=sa.Integer(), nullable=False)
