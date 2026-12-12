import { apiClient, ApiRequestError } from './client';
import { invalidate } from './operationsFeed';
import { stopSimulationRun } from '../features/simulation/stopRun';
import { LIVE_SIMULATION_SECONDS_PER_WALL_SECOND } from '../features/simulation/playback';
import { compareRuns, loadBenchmark } from '../features/analytics/runPairs';
import { formatStoreName } from '../utils/displayLabels';
import type { components } from '../types/api';

type Schema = components['schemas'];
export type Order = Schema['Order'];
export type Store = Schema['Store'];
export type OrderInput = Schema['OrderCreateRequest'];
export type Run = Schema['SimulationRun'];
type Plan = Schema['DispatchPlan'];
type Reason = Schema['DecisionReason'];
export type Disruption = Schema['DisruptionType'];
export type SimParams = Schema['SimulationCreateRequest'] & { paced: boolean };
export const defaults = {
  name: 'Bengaluru Peak Hour — Demo',
  random_seed: 42,
  store_count: 3,
  rider_count: 30,
  orders_per_day: 2000,
  sku_count: 40,
  scenario_duration_hours: 24,
  baseline_policy: 'nearest_store_first_available_rider',
  include_demand_surge: true,
  include_rain_disruption: true,
  include_rider_shortage: false,
  include_store_stock_out: true,
} satisfies Schema['SimulationCreateRequest'];

async function place(payload: OrderInput) {
  const { data } = await apiClient.POST('/api/v1/orders', {
    body: { ...payload, is_simulated: true },
  });
  if (!data?.order?.id || !data.order.is_simulated)
    throw new Error('Order creation was not confirmed.');
  return data.order;
}
export async function createJudgeOrder(payload: OrderInput) {
  const order = await place(payload);
  invalidate('orders', 'summary', 'map');
  return order;
}

type StoreRef = { id: string; name: string };
function storeRef(store: Store): StoreRef {
  return { id: store.id, name: formatStoreName(store.store_code, store.name) };
}

// Display reference only. Spherical distance ordering, without eligibility or routing rules.
export function nearest(order: Order, stores: Store[]) {
  const rad = Math.PI / 180;
  const { latitude, longitude } = order.customer_location;
  let closest: Store | null = null,
    minimum = Infinity;
  for (const store of stores) {
    if (store.is_simulated !== order.is_simulated) continue;
    const point = store.location;
    const hav =
      Math.sin(((point.latitude - latitude) * rad) / 2) ** 2 +
      Math.cos(latitude * rad) *
        Math.cos(point.latitude * rad) *
        Math.sin(((point.longitude - longitude) * rad) / 2) ** 2;
    if (hav < minimum) {
      minimum = hav;
      closest = store;
    }
  }
  return closest ? storeRef(closest) : null;
}

export type InstantOutcome = {
  orderId: string;
  status: 'assigned' | 'unassigned' | 'failed';
  assignedStore: StoreRef | null;
  riderId: string | null;
  batchId: string | null;
  batchSize: number | null;
  etaMinutes: number | null;
  decision_reasons: Reason[];
  rejection_reasons: Reason[];
};
export async function dispatch(mode: Run['mode'], orders: Order[]) {
  if (!orders.length) throw new Error('Select orders before dispatch.');
  const { data } = await apiClient.POST('/api/v1/dispatch/optimize', {
    body: { mode, order_ids: orders.map((o) => o.id) },
  });
  if (!data?.dispatch_plan_id)
    throw new Error(
      'Dispatch could not be confirmed. Check saved orders before retrying.',
    );
  const saved = await apiClient.GET(
    '/api/v1/dispatch/plans/{dispatch_plan_id}',
    { params: { path: { dispatch_plan_id: data.dispatch_plan_id } } },
  );
  if (!saved.data || saved.data.dispatch_plan_id !== data.dispatch_plan_id)
    throw new Error('Saved plan unavailable.');
  return saved.data;
}

export async function outcome(
  order: Order,
  plan: Plan,
  stores: Store[],
): Promise<InstantOutcome> {
  const assignment = plan.assignments.find((a) =>
    a.order_ids.includes(order.id),
  );
  const rejected = plan.unassigned_orders.find((r) => r.order_id === order.id);
  if (!assignment && !rejected && !plan.unassigned_order_ids.includes(order.id))
    throw new Error('Saved plan is missing an order.');
  const store = stores.find((s) => s.id === assignment?.store_id);
  // An ETA read failure must not erase a committed dispatch or imply rejection.
  const eta = await apiClient
    .GET('/api/v1/orders/{order_id}/eta', {
      params: { path: { order_id: order.id } },
      signal: AbortSignal.timeout(10000),
    })
    .then(({ data }) => data?.eta)
    .catch(() => null);
  return {
    orderId: order.id,
    status: assignment ? 'assigned' : 'unassigned',
    assignedStore: assignment
      ? store
        ? storeRef(store)
        : {
            id: assignment.store_id,
            name: formatStoreName(assignment.store_id),
          }
      : null,
    riderId: assignment?.rider_id ?? null,
    batchId: assignment?.batch_id ?? null,
    batchSize: assignment?.order_ids.length ?? null,
    etaMinutes: eta?.order_id === order.id ? eta.eta_seconds / 60 : null,
    decision_reasons: assignment?.decision_reasons ?? [],
    rejection_reasons: rejected?.decision_reasons ?? [],
  };
}

// The generator prorates orders_per_day by scenario_duration_hours / 24.
export function quickPreset(count: 50 | 100): SimParams {
  return {
    ...defaults,
    name:
      count === 50
        ? 'Bengaluru rain · 50 base orders'
        : 'Bengaluru demand surge · 100 base orders',
    scenario_duration_hours: 1,
    orders_per_day: count * 24,
    rider_count: count === 50 ? 8 : 10,
    include_rain_disruption: count === 50,
    include_demand_surge: count === 100,
    paced: false,
  };
}

export async function simulationOrders(run_id: string, signal: AbortSignal) {
  return (await orderSnapshot(run_id, signal)).orders;
}

export async function orderSnapshot(run_id: string, signal: AbortSignal) {
  const orders: Order[] = [];
  for (let page = 1; ; page++) {
    const { data } = await apiClient.GET(
      '/api/v1/simulations/{run_id}/orders',
      { params: { path: { run_id }, query: { page, page_size: 100 } }, signal },
    );
    if (!data?.items) throw new Error('Order snapshot unavailable');
    orders.push(...data.items);
    if (orders.length >= data.total)
      return { orders, cutoff: Date.parse(data.simulation_time) };
    if (!data.items.length) throw new Error('Incomplete order snapshot');
  }
}

export function isActive(run?: Run) {
  return run?.status === 'queued' || run?.status === 'running';
}
export async function startPairedSimulationRuns(
  params: Partial<SimParams> = {},
  onCreated?: (run: Run) => void,
) {
  const { paced = false, ...config } = params;
  const body = {
    ...defaults,
    ...config,
    simulation_seconds_per_wall_second: paced
      ? (config.simulation_seconds_per_wall_second ??
        LIVE_SIMULATION_SECONDS_PER_WALL_SECOND)
      : null,
  };
  async function submit(mode: Run['mode']) {
    const { data } = await apiClient.POST('/api/v1/simulations', {
      params: { query: { mode } },
      body,
    });
    if (!data?.id || data.mode !== mode)
      throw new Error('Simulation start was not confirmed.');
    onCreated?.(data);
    invalidate('simulation');
    return data;
  }
  const baselineRun = await submit('baseline');
  const optimizedRun = await submit('optimized');
  return { baselineRun, optimizedRun };
}
export async function fetchRun(run_id: string, signal?: AbortSignal) {
  const { data } = await apiClient.GET('/api/v1/simulations/{run_id}', {
    params: { path: { run_id } },
    signal,
  });
  if (data?.id !== run_id) throw new Error('Run detail unavailable.');
  return data;
}
export async function injectPairedDisruption(
  baselineRunId: string,
  optimizedRunId: string,
  disruptionType: Disruption,
) {
  return Promise.allSettled(
    [baselineRunId, optimizedRunId].map(async (run_id) => {
      const run = await fetchRun(run_id);
      if (run.status !== 'running') return null;
      try {
        const { data } = await apiClient.POST(
          '/api/v1/simulations/{run_id}/disruptions',
          {
            params: { path: { run_id } },
            body: { disruption_type: disruptionType },
          },
        );
        invalidate('simulation');
        return data;
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 409)
          return null;
        throw error;
      }
    }),
  );
}
export { stopSimulationRun };
export function stopAllActiveRuns(runs: Run[]) {
  return Promise.allSettled(
    runs.filter(isActive).map((run) => stopSimulationRun(run.id)),
  );
}
export function fetchLatestCompletedPair(
  signal = new AbortController().signal,
) {
  return loadBenchmark(signal);
}
export function fetchPairedComparison(
  b: string,
  o: string,
  signal = new AbortController().signal,
) {
  return compareRuns({ b, o }, signal);
}
