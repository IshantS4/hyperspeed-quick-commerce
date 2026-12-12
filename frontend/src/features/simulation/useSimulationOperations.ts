import { useCallback } from 'react';
import { ApiRequestError, apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';

export function useSimulationOperations(linkedRunId?: string | null, discover = true) {
  const discoverRun = discover && !linkedRunId;
  const loadRun = useCallback(async (signal: AbortSignal) => {
    if (!discoverRun) return undefined;
    const { data } = await apiClient.GET('/api/v1/simulations', {
      params: { query: { page_size: 10 } },
      signal,
    });
    const run = data?.items.find((item) => item.status === 'running') ?? data?.items[0];
    return run?.scenario?.preset === 'simulation_2' ? run.id : undefined;
  }, [discoverRun]);
  const discoveredRun = useSnapshot('simulation', loadRun, discoverRun ? 3_000 : undefined);
  const runId = linkedRunId ?? discoveredRun?.data;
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
  const operations = useSnapshot('simulation', loadOperations, runId ? 1_000 : undefined);
  return { runId, operations };
}
