"""Persist dispatch diagnostics and scope planning orders to a simulation run."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("dispatch_plans", sa.Column("diagnostics", postgresql.JSONB(), nullable=True))
    op.add_column("orders", sa.Column("simulation_run_id", sa.Uuid(), nullable=True))
    op.create_index("ix_orders_simulation_run_id", "orders", ["simulation_run_id"])
    op.create_foreign_key(
        "fk_orders_simulation_run_id_simulation_runs",
        "orders",
        "simulation_runs",
        ["simulation_run_id"],
        ["id"],
    )


def downgrade() -> None:
    op.drop_constraint("fk_orders_simulation_run_id_simulation_runs", "orders", type_="foreignkey")
    op.drop_index("ix_orders_simulation_run_id", table_name="orders")
    op.drop_column("orders", "simulation_run_id")
    op.drop_column("dispatch_plans", "diagnostics")
