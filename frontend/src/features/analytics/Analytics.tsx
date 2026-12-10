import { useCallback, useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import { DataState, requestErrorDescription, timestamp } from '../../app/ui';
import { ComparisonResults } from './Comparison';

const runIdPattern =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const policies = ['baseline', 'optimized'] as const;
const loadRuns = async (signal: AbortSignal) =>
  (
    await apiClient.GET('/api/v1/simulations', {
      params: { query: { status: 'completed', page_size: 100 } },
      signal,
    })
  ).data;

export function Analytics() {
  const runs = useSnapshot('simulation', loadRuns);
  const [baseline, setBaseline] = useState('');
  const [optimized, setOptimized] = useState('');
  const [selection, setSelection] = useState<{
    baseline: string;
    optimized: string;
  }>();
  const loadComparison = useCallback(
    async (signal: AbortSignal) => {
      if (!selection) return;
      return (
        await apiClient.GET('/api/v1/analytics/comparison', {
          params: {
            query: {
              baseline_run_id: selection.baseline,
              optimized_run_id: selection.optimized,
            },
          },
          signal,
        })
      ).data;
    },
    [selection],
  );
  const result = useSnapshot('simulation', loadComparison);

  function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSelection({ baseline, optimized });
  }

  return (
    <div className="stack">
      <section className="panel">
        <div className="panel-header">
          <h2>Baseline vs. optimized</h2>
          <span className="pill" data-status="simulation">
            SIMULATION
          </span>
        </div>
        <form className="phase-content form-stack" onSubmit={compare}>
          <p className="muted">
            Compare completed runs with matching seeds, settings, and disruption
            schedules.
          </p>
          <div className="comparison-inputs">
            {policies.map((mode) => (
              <label key={mode}>
                {mode === 'baseline' ? 'Baseline run ID' : 'Optimized run ID'}
                <input
                  required
                  pattern={runIdPattern}
                  list={`${mode}-runs`}
                  className="mono"
                  value={mode === 'baseline' ? baseline : optimized}
                  onChange={(event) =>
                    (mode === 'baseline' ? setBaseline : setOptimized)(
                      event.target.value,
                    )
                  }
                />
                <datalist id={`${mode}-runs`}>
                  {runs?.data?.items
                    .filter((run) => run.mode === mode)
                    .map((run) => (
                      <option key={run.id} value={run.id}>
                        {run.scenario?.name ?? 'Saved run'} · seed{' '}
                        {run.scenario?.random_seed ?? '—'} ·{' '}
                        {timestamp(run.created_at)}
                      </option>
                    ))}
                </datalist>
              </label>
            ))}
          </div>
          {!runs && (
            <p className="muted" role="status">
              Loading completed runs…
            </p>
          )}
          {runs?.error && (
            <DataState
              kind="error"
              compact
              title="Completed runs are unavailable"
              description={requestErrorDescription(
                runs.error,
                'completed runs',
              )}
            />
          )}
          {runs?.data?.total === 0 && (
            <p className="muted">
              No completed runs.{' '}
              <Link className="entity-link" to="/simulation">
                Go to Simulation
              </Link>
            </p>
          )}
          <div>
            <button type="submit" className="primary flow-button">
              <span className="flow-button-label">Compare runs</span>
              <span className="flow-button-arrow" aria-hidden="true">
                <ArrowRight size={15} />
              </span>
            </button>
          </div>
        </form>
      </section>
      <ComparisonResults
        data={result?.data}
        error={result?.error}
        loading={!!selection && !result}
      />
    </div>
  );
}
