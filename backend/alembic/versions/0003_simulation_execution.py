"""Store simulation provenance, elapsed time, adaptations and decision latency."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

LATENCY_FIELDS = (
    "decision_latency_total_seconds",
    "decision_latency_per_order_p50_seconds",
    "decision_latency_per_order_p95_seconds",
    "decision_latency_per_order_max_seconds",
    "decision_latency_per_order_seconds",
)


def upgrade() -> None:
    op.add_column("simulation_scenarios", sa.Column("algorithm_version", sa.String()))
    op.add_column("simulation_runs", sa.Column("random_seed", sa.BigInteger()))
    op.execute(
        "UPDATE simulation_runs AS run SET random_seed = scenario.random_seed "
        "FROM simulation_scenarios AS scenario WHERE scenario.id = run.scenario_id"
    )
    op.add_column(
        "simulation_runs",
        sa.Column("elapsed_seconds", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column("simulation_runs", sa.Column("dispatch_sample", postgresql.JSONB()))
    op.add_column(
        "disruption_events",
        sa.Column("starts_at_seconds", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "disruption_events",
        sa.Column("adaptations", postgresql.JSONB(), nullable=False, server_default="[]"),
    )
    for column in LATENCY_FIELDS:
        op.add_column("simulation_metrics", sa.Column(column, sa.Float()))


def downgrade() -> None:
    for column in LATENCY_FIELDS:
        op.drop_column("simulation_metrics", column)
    op.drop_column("disruption_events", "adaptations")
    op.drop_column("disruption_events", "starts_at_seconds")
    op.drop_column("simulation_runs", "dispatch_sample")
    op.drop_column("simulation_runs", "elapsed_seconds")
    op.drop_column("simulation_runs", "random_seed")
    op.drop_column("simulation_scenarios", "algorithm_version")
