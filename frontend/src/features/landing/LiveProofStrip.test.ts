import { preferredPairs } from '../analytics/runPairs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../../api/client';
import { loadBenchmark } from './LiveProofStrip';

const get = vi.hoisted(() => vi.fn());
vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  apiClient: { GET: get },
}));

const run = (id: string, mode: string, seed: number) => ({
  id,
  mode,
  scenario: { random_seed: seed },
  status: 'completed',
});
const load = () => loadBenchmark(new AbortController().signal);

describe('landing benchmark', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('checks older pages and skips incompatible pairs without mixing seeds', async () => {
    const ids = { baseline_run_id: 'b', optimized_run_id: 'o' };
    const comparison = {
      ...ids,
      baseline: { delivered_order_count: 0, undelivered_order_count: 0 },
      optimized: { delivered_order_count: 0, undelivered_order_count: 0 },
      delta_percent: {},
    };
    get
      .mockResolvedValueOnce({
        data: {
          items: [run('o', 'optimized', 0), run('other', 'baseline', 42)],
          total: 4,
          page_size: 2,
        },
      })
      .mockResolvedValueOnce({
        data: {
          items: [run('conflict', 'baseline', 0), run('b', 'baseline', 0)],
          total: 4,
          page_size: 2,
        },
      })
      .mockRejectedValueOnce(new ApiRequestError(409, 'Different scenarios'))
      .mockResolvedValueOnce({ data: comparison });
    expect(await load()).toEqual({ seed: 0, comparison });
    expect(get.mock.calls[1]?.[1].params.query.page).toBe(2);
    expect(get.mock.calls[2]?.[1].params.query.baseline_run_id).toBe(
      'conflict',
    );
    expect(get.mock.calls[3]?.[1].params.query).toEqual(ids);
  });

  it('requires both completed policies', async () => {
    get.mockResolvedValueOnce({
      data: {
        items: [
          run('b', 'baseline', 42),
          { ...run('o', 'optimized', 42), status: 'running' },
        ],
        total: 2,
        page_size: 2,
      },
    });
    expect(await load()).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('rejects empty snapshots instead of displaying invalid counts', async () => {
    get
      .mockResolvedValueOnce({
        data: {
          items: [run('b', 'baseline', 42), run('o', 'optimized', 42)],
          total: 2,
          page_size: 2,
        },
      })
      .mockResolvedValueOnce({
        data: { baseline: {}, optimized: {}, delta_percent: {} },
      });
    await expect(load()).rejects.toThrow('Comparison unavailable');
  });

  it('keeps outages distinct from an empty history', async () => {
    get.mockRejectedValueOnce(new Error('offline'));
    await expect(load()).rejects.toThrow('offline');
  });
});

it('ranks measured Seed-42 volume across pages above recency and configured volume', async () => {
  const group = (
    id: string,
    seed: number,
    orders: number,
    delivered: number,
    undelivered: number,
  ) =>
    ['baseline', 'optimized'].map((mode) => ({
      ...run(id + mode, mode, seed),
      scenario: { random_seed: seed, orders_per_day: orders },
      kpi_summary: {
        delivered_order_count: delivered,
        undelivered_order_count: undelivered,
      },
    }));
  get
    .mockResolvedValueOnce({
      data: {
        items: [
          ...group('other', 7, 4000, 4000, 0),
          ...group('tiny', 42, 2400, 50, 0),
        ],
        total: 8,
        page_size: 4,
      },
    })
    .mockResolvedValueOnce({
      data: {
        items: [
          ...group('full', 42, 2000, 1500, 500),
          ...group('medium', 42, 1900, 1900, 0),
        ],
        total: 8,
        page_size: 4,
      },
    });
  const pairs = await preferredPairs(new AbortController().signal);
  expect(pairs.map((pair) => pair.b)).toEqual([
    'fullbaseline',
    'mediumbaseline',
    'tinybaseline',
    'otherbaseline',
  ]);
});
