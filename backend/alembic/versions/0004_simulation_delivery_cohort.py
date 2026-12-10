"""Persist delivered-order outcomes for paired cohort comparisons."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("simulation_runs", sa.Column("delivered_order_outcomes", postgresql.JSONB()))


def downgrade() -> None:
    op.drop_column("simulation_runs", "delivered_order_outcomes")
