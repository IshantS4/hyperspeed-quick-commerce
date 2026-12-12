import { useEffect, useMemo, useState } from 'react';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import {
  fetchRun,
  isActive,
  orderSnapshot,
  type Run,
} from '../../api/pairedArenaApi';
import { rememberedBattle, type BattlePair } from '../../state/ArenaContext';
import { completedPairs, firstCompatible } from '../analytics/runPairs';
import type { components } from '../../types/api';

export type Operations = components['schemas']['MapOperationsResponse'];
export type Source = { data: Operations; cutoff: number; run?: Run };

async function* seed42(signal: AbortSignal) {
  for await (const pair of completedPairs(signal))
    if (pair.seed === 42) yield pair;
}
async function restore(
  signal: AbortSignal,
  linked?: string,
): Promise<BattlePair | undefined> {
  const ids = rememberedBattle();
  if (linked && !ids.includes(linked)) return readPair([linked], signal);
  if (ids.length) {
    try {
      const saved = await readPair(ids, signal);
      if (
        linked ||
        isActive(saved.baselineRun) ||
        isActive(saved.optimizedRun) ||
        (saved.baselineRun?.status === 'completed' &&
          saved.optimizedRun?.status === 'completed')
      )
        return saved;
    } catch {
      signal.throwIfAborted();
    }
  }
  if (linked) return readPair([linked], signal);
  const latest = await firstCompatible(seed42(signal), signal);
  if (latest)
    return readPair(
      [latest.comparison.baseline_run_id, latest.comparison.optimized_run_id],
      signal,
    );
}
async function readPair(ids: string[], signal: AbortSignal) {
  const runs = await Promise.all(ids.map((id) => fetchRun(id, signal)));
  return {
    baselineRun: runs.find((r) => r.mode === 'baseline'),
    optimizedRun: runs.find((r) => r.mode === 'optimized'),
  };
}

export function useBattlePair(active?: BattlePair, linked?: string) {
  const current =
    !linked ||
    [active?.baselineRun?.id, active?.optimizedRun?.id].includes(linked)
      ? active
      : undefined;
  const [result, setResult] = useState<{
    pair?: BattlePair;
    error?: boolean;
  }>();
  const restoring = !current;
  useEffect(() => {
    if (!restoring) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(30000),
    ]);
    setResult(undefined);
    void restore(signal, linked)
      .then((pair) => {
        if (!controller.signal.aborted) setResult({ pair });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ error: true });
      });
    return () => controller.abort();
  }, [restoring, linked]);
  return {
    pair: current ?? result?.pair,
    loading: restoring && !result,
    error: restoring && result?.error,
  };
}

// Completed runs are immutable. Read both policies once so switching never
// has to wait for another page of orders. Only poll while the run advances.
export function useRunSource(run: Run | undefined, enabled: boolean) {
  const [state, setState] = useState<{
    id: string;
    source?: Source;
    error?: boolean;
  }>();
  const id = enabled ? run?.id : undefined;
  const status = run?.status;
  useEffect(() => {
    if (!id || !status) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read(runId: string) {
      let moving = status === 'queued' || status === 'running';
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(60000),
      ]);
      try {
        const detail = await fetchRun(runId, signal);
        moving = isActive(detail);
        if (detail.status === 'queued') return;
        const [operations, orders] = await Promise.all([
          apiClient.GET('/api/v1/simulations/{run_id}/operations', {
            params: { path: { run_id: runId } },
            signal,
          }),
          orderSnapshot(runId, signal),
        ]);
        if (!operations.data || operations.data.run_id !== runId)
          throw new Error('Playback unavailable');
        const data = operations.data;
        // During playback new arrivals may shift page boundaries. Keep the most
        // recent copy of each order and the active routes from this run only.
        const byId = new Map(orders.orders.map((o) => [o.id, o]));
        if (moving)
          for (const order of data.orders)
            if (!byId.has(order.id)) byId.set(order.id, order);
        const sample = detail.dispatch_sample?.route;
        const routes =
          sample && !data.routes.some((r) => r.id === sample.id)
            ? [...data.routes, sample]
            : data.routes;
        const source = {
          data: { ...data, routes, orders: [...byId.values()] },
          cutoff: orders.cutoff,
          run: detail,
        };
        if (!controller.signal.aborted) setState({ id: runId, source });
      } catch {
        if (!controller.signal.aborted)
          setState((old) => ({
            id: runId,
            source: old?.id === runId ? old.source : undefined,
            error: true,
          }));
      } finally {
        if (!controller.signal.aborted && moving)
          timer = setTimeout(() => void read(runId), 4000);
      }
    }
    void read(id);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, status]);
  return state?.id === id ? state : undefined;
}

export function useLiveSource(enabled: boolean, orderId?: string) {
  const load = useMemo(() => {
    let last = -Infinity;
    return async (signal: AbortSignal): Promise<Source | undefined> => {
      if (!enabled) return;
      const wait = 3000 - (performance.now() - last);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      signal.throwIfAborted();
      last = performance.now();
      const { data } = await apiClient.GET('/api/v1/map/operations', {
        signal,
      });
      if (!data) throw new Error('Queue unavailable');
      const orders = data.orders.filter(
        (o) => o.status !== 'delivered' && o.status !== 'cancelled',
      );
      if (orderId && !orders.some((o) => o.id === orderId)) {
        const detail = await apiClient
          .GET('/api/v1/orders/{order_id}', {
            params: { path: { order_id: orderId } },
            signal,
          })
          .catch(() => undefined);
        if (detail?.data) orders.push(detail.data);
      }
      return { data: { ...data, orders }, cutoff: Date.now() };
    };
  }, [enabled, orderId]);
  const result = useSnapshot('map', load);
  return { source: result?.data, error: !!result?.error };
}
