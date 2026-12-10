"""Measure the actual optimized simulation planning cycle on concurrent active orders."""

import argparse
import json
import os
import platform
import sys
from dataclasses import asdict
from pathlib import Path
from uuid import uuid4

from app.core.config import Settings
from app.domain.enums import DispatchMode
from app.metrics.kpi import latency_summary
from app.schemas.simulation import SimulationCreateRequest
from app.simulation.engine import SimulationEngine
from app.simulation.generator import create_scenario


def cgroup_setting(name: str) -> str | None:
    path = Path("/sys/fs/cgroup") / name
    return path.read_text().strip() if path.is_file() else None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--orders", type=int, default=550)
    parser.add_argument("--stores", type=int, default=6)
    parser.add_argument("--riders", type=int, default=90)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--repetitions", type=int, default=10)
    args = parser.parse_args()
    if args.orders < 500 or args.repetitions < 1:
        parser.error("At least 500 active orders and one repetition are required")

    scenario = create_scenario(
        SimulationCreateRequest(
            random_seed=args.seed,
            store_count=args.stores,
            rider_count=args.riders,
            orders_per_day=args.orders,
            scenario_duration_hours=1,
            scheduled_disruptions=[],
        ),
        Settings(),
        uuid4(),
    )
    samples = []
    modes = set()
    for _ in range(args.repetitions):
        engine = SimulationEngine(
            scenario, uuid4(), DispatchMode.OPTIMIZED, concurrent_orders=args.orders
        )
        engine.advance(0, inclusive=True)
        sample = engine.measurements[0]
        if sample.order_count != args.orders or sample.assigned_order_count == 0:
            raise RuntimeError("Benchmark did not execute a qualifying dispatch cycle")
        modes.add(engine.routing_mode)
        samples.append(sample)
    total = sum(sample.decision_latency_seconds for sample in samples)
    output = {
        "algorithm_version": scenario.algorithm_version,
        "mode": DispatchMode.OPTIMIZED,
        "routing_modes": sorted(modes),
        "external_routing_enabled": False,
        "external_routing_seconds": 0.0,
        "random_seed": scenario.random_seed,
        "active_orders_per_cycle": args.orders,
        "store_count": args.stores,
        "rider_count": args.riders,
        "sku_count": scenario.sku_count,
        "repetitions": args.repetitions,
        "optimization_config": scenario.optimization_config.model_dump(mode="json"),
        "runtime": {
            "python": platform.python_version(),
            "platform": platform.platform(),
            "logical_cpu_count": os.cpu_count(),
            "process_cpu_affinity_count": len(os.sched_getaffinity(0))
            if hasattr(os, "sched_getaffinity")
            else None,
            "cpu_quota": cgroup_setting("cpu.max"),
            "memory_limit_bytes": cgroup_setting("memory.max"),
            "implementation": sys.implementation.name,
        },
        "decision_latency_seconds": latency_summary(
            sample.decision_latency_seconds for sample in samples
        ),
        "decision_latency_total_seconds": total,
        "decision_latency_per_order_seconds": total / (args.orders * args.repetitions),
        "decision_latency_per_order_percentiles_seconds": latency_summary(
            sample.decision_latency_seconds / sample.order_count for sample in samples
        ),
        "solver_duration_seconds": latency_summary(
            sample.solver_duration_seconds for sample in samples
        ),
        "routing_provider_seconds": latency_summary(
            sample.routing_provider_seconds for sample in samples
        ),
        "samples": [asdict(sample) for sample in samples],
    }
    print(json.dumps(output, default=lambda timestamp: timestamp.isoformat(), indent=2))


if __name__ == "__main__":
    main()
