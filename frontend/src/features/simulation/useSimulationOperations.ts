import { useCallback } from 'react';
import { ApiRequestError, apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';

export function useSimulationOperations(
  linkedRunId?: string | null,
  discover = true,
  pollMilliseconds = 1_000,
) {
  const discoverRun = discover && !linkedRunId;
  const loadRun = useCallback(async (signal: AbortSignal) => {
    if (linkedRunId) {
      return (await apiClient.GET('/api/v1/simulations/{run_id}', {
        params: { path: { run_id: linkedRunId } }, signal,
      })).data;
    }
    if (!discoverRun) return undefined;
    const { data } = await apiClient.GET('/api/v1/simulations', {
      params: { query: { page_size: 10 } },
      signal,
    });
    const runs = data?.items.filter((item) => item.scenario?.preset === 'simulation_2') ?? [];
    return runs.find((item) => item.status === 'running') ??
      runs.find((item) => item.status === 'queued') ??
      runs.find((item) => item.status === 'completed' || (item.status === 'cancelled' && (item.elapsed_seconds ?? 0) > 0));
  }, [discoverRun, linkedRunId]);
  const discoveredRun = useSnapshot('simulation', loadRun, discoverRun || linkedRunId ? 3_000 : undefined);
  const run = discoveredRun?.data ?? discoveredRun?.previousData;
  const runId = linkedRunId ?? run?.id;
  const loadOperations = useCallback(async (signal: AbortSignal) => {
    if (!runId) return undefined;
    try {
      const { data } = await apiClient.GET('/api/v1/simulations/{run_id}/operations', {
        params: { path: { run_id: runId } },
        signal,
      });
      return data;
    } catch (error) {
      if (!(error instanceof ApiRequestError) || error.status !== 404 || linkedRunId) throw error;
      return undefined;
    }
  }, [linkedRunId, runId]);
  const operations = useSnapshot('simulation', loadOperations, runId ? pollMilliseconds : undefined);
  return { runId, run, operations };
}
