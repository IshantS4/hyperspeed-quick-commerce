"""Submit and monitor persisted simulations through the local backend API."""

import argparse
import json
import sys
from pathlib import Path
from time import monotonic, sleep

import httpx


def request(client: httpx.Client, method: str, path: str, **kwargs) -> dict:
    response = client.request(method, path, **kwargs)
    if response.is_error:
        raise SystemExit(f"{method} {path} returned {response.status_code}: {response.text}")
    return response.json()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:8000/api/v1/")
    parser.add_argument("--mode", choices=("baseline", "optimized", "both"), default="both")
    parser.add_argument("--scenario", help="Simulation request JSON file or - (stdin)")
    parser.add_argument("--seed", dest="random_seed", type=int)
    parser.add_argument("--stores", dest="store_count", type=int)
    parser.add_argument("--riders", dest="rider_count", type=int)
    parser.add_argument("--orders-per-day", type=int)
    parser.add_argument("--skus", dest="sku_count", type=int)
    parser.add_argument("--hours", dest="scenario_duration_hours", type=int)
    parser.add_argument("--timeout-seconds", type=float, default=600)
    parser.add_argument("--ids-only", action="store_true", help="Print only the saved run IDs")
    args = parser.parse_args()
    payload = {}
    if args.scenario == "-":
        payload = json.load(sys.stdin.buffer)
    elif args.scenario:
        payload = json.loads(Path(args.scenario).read_bytes())
    for key in (
        "random_seed", "store_count", "rider_count", "orders_per_day", "sku_count",
        "scenario_duration_hours",
    ):
        value = getattr(args, key)
        if value is not None:
            payload[key] = value

    modes = ("baseline", "optimized") if args.mode == "both" else (args.mode,)
    with httpx.Client(base_url=args.base_url, timeout=30) as client:
        ids = {
            mode: request(client, "POST", "simulations", params={"mode": mode}, json=payload)["id"]
            for mode in modes
        }
        if not args.ids_only:
            print(json.dumps(ids), flush=True)
        deadline = monotonic() + args.timeout_seconds
        for mode, run_id in ids.items():
            while monotonic() < deadline:
                run = request(client, "GET", f"simulations/{run_id}")
                if run["status"] == "completed":
                    if not args.ids_only:
                        result = {"mode": mode, "run_id": run_id, "metrics": run["kpi_summary"]}
                        print(json.dumps(result))
                    break
                if run["status"] in ("failed", "cancelled"):
                    raise SystemExit(f"Simulation {run_id} ended with status {run['status']}")
                sleep(0.25)
            else:
                raise SystemExit(f"Timed out waiting for simulation {run_id}")
        if len(ids) == 2:
            comparison = request(
                client,
                "GET",
                "analytics/comparison",
                params={"baseline_run_id": ids["baseline"], "optimized_run_id": ids["optimized"]},
            )
            if not args.ids_only:
                print(json.dumps(comparison, indent=2))
        if args.ids_only:
            print(json.dumps(ids))


if __name__ == "__main__":
    main()
