import { totalGenerated } from './GeneratedTotal';
import { apiClient, ApiRequestError } from '../../api/client';
import type { components } from '../../types/api';
type Run = components['schemas']['SimulationRun'];
export type Pair = {
  b: string;
  o: string;
  seed: number;
  created: string;
  orders: number;
  measuredOrders: number | null;
  duration?: number;
};

// Newest first. Retain only display metadata across pages, not whole scenario snapshots.
export async function* completedPairs(signal: AbortSignal) {
  const seen = new Map<
    string,
    (Pick<Run, 'id' | 'mode' | 'created_at'> & { total: number | null })[]
  >();
  for (let page = 1; ; page++) {
    const { data } = await apiClient.GET('/api/v1/simulations', {
      params: { query: { status: 'completed', page, page_size: 20 } },
      signal,
    });
    if (!data?.items) throw new Error('Run history unavailable');
    for (const run of data.items) {
      if (run.status !== 'completed' || run.scenario?.random_seed == null)
        continue;
      const { random_seed: seed, orders_per_day: orders } = run.scenario;
      const { simulation_day_seconds, store_count, rider_count, sku_count } =
        run.scenario;
      const group = [
        seed,
        orders,
        simulation_day_seconds,
        store_count,
        rider_count,
        sku_count,
      ].join(':');
      const summary = run.kpi_summary;
      const total = summary ? totalGenerated(summary) : null;
      const recent = seen.get(group) ?? [];
      for (const other of recent) {
        if (other.mode === run.mode) continue;
        const [baseline, optimized] =
          run.mode === 'baseline' ? [run, other] : [other, run];
        yield {
          b: baseline.id,
          o: optimized.id,
          seed,
          orders,
          created: other.created_at,
          duration: simulation_day_seconds,
          measuredOrders: total === other.total ? total : null,
        };
      }
      recent.push({
        total,
        id: run.id,
        mode: run.mode,
        created_at: run.created_at,
      });
      seen.set(group, recent);
    }
    if (!data.items.length || page * data.page_size >= data.total) return;
  }
}

export async function compareRuns(
  { b, o }: Pick<Pair, 'b' | 'o'>,
  signal: AbortSignal,
) {
  const { data } = await apiClient.GET('/api/v1/analytics/comparison', {
    params: { query: { baseline_run_id: b, optimized_run_id: o } },
    signal,
  });
  if (
    !data?.baseline ||
    !data.optimized ||
    !data.delta_percent ||
    ![data.baseline, data.optimized].every(
      (metrics) =>
        Number.isFinite(metrics.delivered_order_count) &&
        Number.isFinite(metrics.undelivered_order_count),
    )
  )
    throw new Error('Comparison unavailable');
  return data;
}

// Only the server can confirm the effective configuration and disruption schedule.
export async function firstCompatible(
  pairs: AsyncIterable<Pair> | Pair[],
  signal: AbortSignal,
) {
  for await (const pair of pairs) {
    try {
      return { seed: pair.seed, comparison: await compareRuns(pair, signal) };
    } catch (error) {
      if (!(error instanceof ApiRequestError && error.status === 409))
        throw error;
    }
  }
  return null;
}
export function loadBenchmark(signal: AbortSignal) {
  return firstCompatible(completedPairs(signal), signal);
}

// The API is newest-first. Stable sorting keeps that order for ties and non-judge runs.
export async function preferredPairs(signal: AbortSignal) {
  const pairs: Pair[] = [];
  for await (const pair of completedPairs(signal)) pairs.push(pair);
  return pairs.sort((a, b) => {
    if (a.seed !== 42 || b.seed !== 42)
      return Number(b.seed === 42) - Number(a.seed === 42);
    return (b.measuredOrders ?? -1) - (a.measuredOrders ?? -1);
  });
}
