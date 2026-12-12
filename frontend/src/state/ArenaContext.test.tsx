import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { pairOrders } from '../features/arena/StoreTransferAlertsTab';
import {
  quickPreset,
  simulationOrders,
  createJudgeOrder,
  dispatch,
  outcome,
  nearest,
  startPairedSimulationRuns,
  injectPairedDisruption,
  stopAllActiveRuns,
  type Order,
  type Store,
} from '../api/pairedArenaApi';
import { subscribeRun, startFeed } from '../api/operationsFeed';
import type { startOperationsSocket } from '../api/wsClient';

const { GET, POST, socket } = vi.hoisted(() => ({
  GET: vi.fn(),
  POST: vi.fn(),
  socket: vi.fn<typeof startOperationsSocket>(),
}));
vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  apiClient: { GET, POST },
}));
vi.mock('../api/wsClient', () => ({ startOperationsSocket: socket }));
beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.useRealTimers());

const near = { id: 'near', name: 'Indiranagar' };
const far = { id: 'far', name: 'Jayanagar' };
it('matches by seeded ID rather than page order and reports transfers, rescues and conflicts', () => {
  const a = {
    id: 'first',
    status: 'delivered',
    assigned_store_id: 'near',
  } as Order;
  const b = { id: 'second', status: 'placed' } as Order;
  const rows = pairOrders(
    [a, b],
    [
      { ...a, id: 'second' },
      { ...a, assigned_store_id: 'far' },
    ],
  );
  expect(rows[0]).toMatchObject({
    conflict: false,
    alerts: ['Store transferred'],
  });
  expect(rows[1]).toMatchObject({
    conflict: true,
    alerts: ['Rescued by HyperSpeed'],
  });
  expect(
    pairOrders([a], [b]).every((row) => row.conflict && !row.alerts.length),
  ).toBe(true);
});
it.each([50, 100] as const)(
  'uses only isolated simulations for %i base orders',
  async (count) => {
    for (const mode of ['baseline', 'optimized'])
      POST.mockResolvedValueOnce({
        data: { id: mode, mode, status: 'queued' },
      });
    await startPairedSimulationRuns(quickPreset(count));
    expect(POST.mock.calls.map((call) => call[0])).toEqual([
      '/api/v1/simulations',
      '/api/v1/simulations',
    ]);
    expect(POST.mock.calls[0]?.[1].body).toEqual(POST.mock.calls[1]?.[1].body);
    expect(POST.mock.calls[0]?.[1].body).toMatchObject({
      random_seed: 42,
      store_count: 3,
      scenario_duration_hours: 1,
      orders_per_day: count * 24,
      rider_count: count === 50 ? 8 : 10,
      simulation_seconds_per_wall_second: null,
    });
  },
);
it('loads every page from the run-scoped snapshot', async () => {
  for (const id of ['first', 'second'])
    GET.mockResolvedValueOnce({ data: { items: [{ id }], total: 2 } });
  expect(await simulationOrders('saved', new AbortController().signal)).toEqual(
    [{ id: 'first' }, { id: 'second' }],
  );
  expect(GET.mock.calls[1]?.[1].params).toEqual({
    path: { run_id: 'saved' },
    query: { page: 2, page_size: 100 },
  });
});
it('never dispatches an empty checkout scope', async () => {
  await expect(dispatch('optimized', [])).rejects.toThrow();
  expect(POST).not.toHaveBeenCalled();
});

it('retains the first run when the second submission fails', async () => {
  const baseline = { id: 'first', mode: 'baseline', status: 'queued' };
  const onCreated = vi.fn();
  POST.mockResolvedValueOnce({ data: baseline }).mockRejectedValueOnce(
    new Error('offline'),
  );
  await expect(startPairedSimulationRuns({}, onCreated)).rejects.toThrow(
    'offline',
  );
  expect(onCreated).toHaveBeenCalledWith(baseline);
  expect(POST).toHaveBeenCalledTimes(2);
});

it('checkout creates matching fresh orders, dispatches distinct IDs, and reads saved plans and individual ETAs', async () => {
  const source = {
    id: 'original',
    is_simulated: true,
    customer_location: { latitude: 13, longitude: 77 },
    items: [{ sku_id: 'SKU-MILK-1L', quantity: 1 }],
    priority: 'normal',
    delivery_address_label: 'Test',
    placed_at: '2026-12-12T05:00:00Z',
    sla_deadline_at: '2026-12-12T05:10:00Z',
  } as Order;
  const stores = [
    {
      id: 'near',
      name: near.name,
      is_simulated: true,
      location: source.customer_location,
    },
    {
      id: 'far',
      name: far.name,
      is_simulated: true,
      location: { latitude: 12, longitude: 77 },
    },
  ] as Store[];
  for (const id of ['a', 'b'])
    POST.mockResolvedValueOnce({ data: { order: { ...source, id } } });
  for (const id of ['a', 'b']) {
    POST.mockResolvedValueOnce({ data: { dispatch_plan_id: id } });
    GET.mockResolvedValueOnce({
      data: {
        dispatch_plan_id: id,
        assignments: [
          {
            order_ids: [id],
            store_id: id === 'a' ? 'near' : 'far',
            decision_reasons: [],
          },
        ],
        unassigned_orders: [],
        unassigned_order_ids: [],
      },
    });
  }
  GET.mockRejectedValueOnce(new Error('ETA unavailable')).mockResolvedValueOnce(
    {
      data: { eta: { order_id: 'b', eta_seconds: 540 } },
    },
  );
  const a = await createJudgeOrder(source);
  const b = await createJudgeOrder(source);
  const planA = await dispatch('baseline', [a]);
  const planB = await dispatch('optimized', [b]);
  const before = await outcome(a, planA, stores);
  const after = await outcome(b, planB, stores);
  expect(POST.mock.calls[0]).toEqual(POST.mock.calls[1]);
  expect(POST.mock.calls[2]?.[1].body).toEqual({
    mode: 'baseline',
    order_ids: ['a'],
  });
  expect(POST.mock.calls[3]?.[1].body).toEqual({
    mode: 'optimized',
    order_ids: ['b'],
  });
  expect(GET.mock.calls.map((call) => call[0])).toEqual([
    '/api/v1/dispatch/plans/{dispatch_plan_id}',
    '/api/v1/dispatch/plans/{dispatch_plan_id}',
    '/api/v1/orders/{order_id}/eta',
    '/api/v1/orders/{order_id}/eta',
  ]);
  expect(before.etaMinutes).toBeNull();
  expect(after.etaMinutes).toBe(9);
  expect(nearest(source, stores)?.name).toBe(near.name);
});

it('multiplexes one socket by run_id, coalesces updates, and resynchronizes both subscriptions', async () => {
  vi.useFakeTimers();
  GET.mockResolvedValue({ data: { status: 'ok' } });
  socket.mockReturnValue(() => {});
  const a = vi.fn(),
    b = vi.fn();
  const offA = subscribeRun('a', a),
    offB = subscribeRun('b', b);
  const stop = startFeed();
  try {
    expect(socket).toHaveBeenCalledTimes(1);
    const options = socket.mock.calls[0]?.[0];
    for (const run_id of ['a', 'a', 'other'])
      options?.onEvent({
        event: 'simulation.progress_updated',
        sequence: 1,
        occurred_at: new Date().toISOString(),
        data: { run_id },
      });
    vi.advanceTimersByTime(1100);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
    await options?.resync(new AbortController().signal);
    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(1);
  } finally {
    offA();
    offB();
    stop();
  }
});

it('submits the unpaced pair sequentially, skips queued disruption and stops both active states', async () => {
  const baseline = { id: 'b', mode: 'baseline', status: 'running' };
  const optimized = { id: 'o', mode: 'optimized', status: 'queued' };
  POST.mockResolvedValueOnce({ data: baseline }).mockResolvedValueOnce({
    data: optimized,
  });
  const pair = await startPairedSimulationRuns();
  expect(POST.mock.calls.map((call) => call[1].params.query.mode)).toEqual([
    'baseline',
    'optimized',
  ]);
  expect(POST.mock.calls[0]?.[1].body).toEqual(POST.mock.calls[1]?.[1].body);
  expect(POST.mock.calls[0]?.[1].body).toMatchObject({
    random_seed: 42,
    store_count: 3,
    rider_count: 30,
    orders_per_day: 2000,
    simulation_seconds_per_wall_second: null,
  });
  GET.mockResolvedValueOnce({ data: baseline }).mockResolvedValueOnce({
    data: optimized,
  });
  POST.mockResolvedValueOnce({ data: { run_id: 'b' } });
  await injectPairedDisruption('b', 'o', 'rain');
  expect(POST).toHaveBeenCalledTimes(3);
  expect(POST.mock.calls[2]?.[1].params.path.run_id).toBe('b');
  POST.mockResolvedValue({ data: { status: 'cancelled' } });
  await stopAllActiveRuns([
    pair.baselineRun,
    pair.optimizedRun,
    { ...pair.optimizedRun, status: 'completed' },
  ]);
  expect(
    POST.mock.calls.slice(3).map((call) => call[1].params.path.run_id),
  ).toEqual(['b', 'o']);
});
