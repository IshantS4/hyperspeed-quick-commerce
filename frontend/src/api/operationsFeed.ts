import { useEffect, useState, useSyncExternalStore } from 'react';
import { apiClient } from './client';
import { startOperationsSocket, type ConnectionState } from './wsClient';
import type { components } from '../types/api';

type Topic = 'map' | 'orders' | 'stores' | 'riders' | 'summary' | 'simulation';
type Summary = components['schemas']['DashboardSummaryResponse'];
type FeedStatus = {
  connection: ConnectionState;
  mode: components['schemas']['DataMode'] | undefined;
  last_updated_at: string | undefined;
};

const initialStatus: FeedStatus = {
  connection: 'connecting',
  mode: undefined,
  last_updated_at: undefined,
};
let status = initialStatus;
const statusListeners = new Set<() => void>();
const listeners: Record<Topic, Set<() => void>> = {
  map: new Set(),
  orders: new Set(),
  stores: new Set(),
  riders: new Set(),
  summary: new Set(),
  simulation: new Set(),
};

const runListeners = new Map<string, Set<() => void>>();

export function subscribeRun(runId: string, listener: () => void) {
  const group = runListeners.get(runId) ?? new Set();
  group.add(listener);
  runListeners.set(runId, group);
  return () => {
    group.delete(listener);
    if (!group.size) runListeners.delete(runId);
  };
}

export function invalidateRun(runId: string) {
  runListeners.get(runId)?.forEach((listener) => listener());
}

function subscribeStatus(listener: () => void) {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

function updateStatus(update: Partial<FeedStatus>) {
  const next = { ...status, ...update };
  if (
    next.connection === status.connection &&
    next.mode === status.mode &&
    next.last_updated_at === status.last_updated_at
  )
    return;
  status = next;
  statusListeners.forEach((listener) => listener());
}

export function useFeedStatus() {
  return useSyncExternalStore(
    subscribeStatus,
    () => status,
    () => initialStatus,
  );
}

export function invalidate(...topics: Topic[]) {
  for (const topic of topics)
    listeners[topic].forEach((listener) => listener());
}

export async function loadSummary(signal: AbortSignal): Promise<Summary> {
  const { data } = await apiClient.GET('/api/v1/dashboard/summary', { signal });
  if (!data) throw new Error('Dashboard snapshot is unavailable.');
  return data;
}

export function startFeed() {
  const dirty = new Set<Topic>();
  const dirtyRuns = new Set<string>();
  const session = new AbortController();
  let flush: ReturnType<typeof setTimeout> | undefined;
  let latestRead = 0;

  async function readStatus(signal: AbortSignal) {
    const request = ++latestRead;
    const [summary, health] = await Promise.all([
      loadSummary(signal),
      apiClient.GET('/api/v1/health', { signal }),
    ]);
    if (signal.aborted || request !== latestRead) return;
    updateStatus({
      mode: health.data?.status === 'degraded' ? 'degraded' : summary.data_mode,
      last_updated_at: summary.last_updated_at,
    });
  }

  function refreshStatus() {
    if (status.connection === 'syncing') return;
    void readStatus(
      AbortSignal.any([session.signal, AbortSignal.timeout(8_000)]),
    ).catch(() => {
      if (!session.signal.aborted && status.connection === 'connected')
        updateStatus({ mode: 'degraded' });
    });
  }

  function schedule(...topics: Topic[]) {
    topics.forEach((topic) => dirty.add(topic));
    flush ??= setTimeout(() => {
      invalidate(...dirty);
      dirtyRuns.forEach(invalidateRun);
      dirtyRuns.clear();
      if (dirty.has('summary')) refreshStatus();
      dirty.clear();
      flush = undefined;
    }, 1000);
  }

  refreshStatus();
  const poll = setInterval(() => {
    refreshStatus();
    // Recover REST visibility during outages and refresh time-dependent SLA filters.
    invalidate('orders', 'summary');
    if (status.connection !== 'connected')
      invalidate('map', 'stores', 'riders');
  }, 15_000);

  const stop = startOperationsSocket({
    onState: (connection) => updateStatus({ connection }),
    async resync(signal) {
      await readStatus(signal);
      if (!signal.aborted) {
        invalidate(
          'map',
          'orders',
          'stores',
          'riders',
          'summary',
          'simulation',
        );
        runListeners.forEach((_, id) => invalidateRun(id));
      }
    },
    onEvent({ event, data }) {
      if (event.startsWith('simulation.')) {
        if (typeof data.run_id === 'string' && runListeners.has(data.run_id))
          dirtyRuns.add(data.run_id);
        schedule('simulation');
      }
      if (event === 'rider.location_updated') {
        schedule('map', 'riders');
      } else if (event.startsWith('rider.')) {
        schedule('map', 'riders', 'summary');
      } else if (event.startsWith('store.')) {
        schedule('map', 'stores', 'summary');
      } else if (event.startsWith('order.') || event === 'sla.warning') {
        schedule('map', 'orders', 'riders', 'summary');
      } else if (
        event.startsWith('dispatch.') ||
        event === 'route.updated' ||
        event === 'simulation.completed'
      ) {
        schedule('map', 'orders', 'stores', 'riders', 'summary');
      }
    },
  });
  return () => {
    session.abort();
    stop();
    clearInterval(poll);
    clearTimeout(flush);
  };
}

export function useSnapshot<T>(
  topic: Topic,
  load: (signal: AbortSignal) => Promise<T | undefined>,
  pollMilliseconds?: number,
  runId?: string,
) {
  const [snapshot, setSnapshot] = useState<{
    load: typeof load;
    data?: T;
    previousData?: T;
    error?: string;
  }>();
  const current = snapshot?.load === load ? snapshot : undefined;

  useEffect(() => {
    const session = new AbortController();
    let pending = false;
    let dirty = false;
    async function refresh() {
      if (pending) {
        dirty = true;
        return;
      }
      pending = true;
      dirty = false;
      try {
        const result = await load(
          AbortSignal.any([session.signal, AbortSignal.timeout(10_000)]),
        );
        if (!session.signal.aborted)
          setSnapshot((previous) => ({
            load,
            data: result,
            previousData: previous?.load === load ? previous.data : undefined,
          }));
      } catch (error) {
        if (!session.signal.aborted)
          setSnapshot((previous) => ({
            load,
            data: previous?.load === load ? previous.data : undefined,
            error: error instanceof Error ? error.message : 'Request failed.',
          }));
      } finally {
        pending = false;
        if (dirty && !session.signal.aborted) void refresh();
      }
    }
    const listener = () => {
      void refresh();
    };
    const unsubscribe = runId ? subscribeRun(runId, listener) : undefined;
    if (!runId) listeners[topic].add(listener);
    listener();
    const poll =
      pollMilliseconds === undefined
        ? undefined
        : setInterval(listener, pollMilliseconds);
    return () => {
      session.abort();
      clearInterval(poll);
      unsubscribe?.();
      listeners[topic].delete(listener);
    };
  }, [topic, load, pollMilliseconds, runId]);

  return current;
}
