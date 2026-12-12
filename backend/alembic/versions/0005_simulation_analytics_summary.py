"""Persist simulation activity and dark store analytics."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("simulation_runs", sa.Column("analytics_summary", postgresql.JSONB()))


def downgrade() -> None:
    op.drop_column("simulation_runs", "analytics_summary")
