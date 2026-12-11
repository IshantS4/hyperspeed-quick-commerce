import { apiClient } from '../../api/client';
import { invalidate } from '../../api/operationsFeed';

export async function stopSimulationRun(runId: string) {
  const { data } = await apiClient.POST('/api/v1/simulations/{run_id}/stop', {
    params: { path: { run_id: runId } },
  });
  if (!data) throw new Error('Simulation stop could not be confirmed.');
  invalidate('simulation', 'map', 'orders', 'riders', 'summary');
  return data;
}
