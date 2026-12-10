import { Link } from 'react-router-dom';
import { DataState, Pager, Status, requestErrorDescription, timestamp } from '../../app/ui';
import type { components } from '../../types/api';

type RunPage = components['schemas']['PaginationEnvelope_SimulationRun_'];

export function RunHistory({
  data,
  error,
  page,
  size,
  onPage,
  onSelect,
}: {
  data?: RunPage;
  error?: string;
  page: number;
  size: number;
  onPage: (page: number) => void;
  onSelect: (id: string) => void;
}) {
  return (
    <section className="panel">
      <div className="panel-header">
        <h2>Saved runs</h2>
        <Link to="/analytics" className="button">
          Compare runs
        </Link>
      </div>
      {error && (
        <DataState
          kind="error"
          compact
          title="Saved runs are unavailable"
          description={requestErrorDescription(error, 'simulation history')}
        />
      )}
      {!data && !error && (
        <p className="notice" role="status">
          Loading run history…
        </p>
      )}
      {data && (
        <>
          {data.items.length === 0 ? (
            <p className="notice">No saved runs on this page.</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Scenario / run ID</th>
                    <th>Policy</th>
                    <th>Status</th>
                    <th>Seed</th>
                    <th>Algorithm</th>
                    <th>Config snapshot</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((run) => (
                    <tr key={run.id}>
                      <td>
                        <button type="button" onClick={() => onSelect(run.id)}>
                          {run.scenario?.name ?? 'Saved run'}
                        </button>
                        <div className="muted mono">{run.id}</div>
                      </td>
                      <td>
                        <Status value={run.mode} />
                      </td>
                      <td>
                        <Status value={run.status} />
                      </td>
                      <td className="mono">
                        {run.scenario?.random_seed ?? '—'}
                      </td>
                      <td className="mono">{run.algorithm_version}</td>
                      <td>
                        {run.scenario ? (
                          <details className="saved-config">
                            <summary>View config</summary>
                            <pre>{JSON.stringify(run.scenario, null, 2)}</pre>
                          </details>
                        ) : (
                          'Unavailable'
                        )}
                      </td>
                      <td className="mono">{timestamp(run.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager page={page} size={size} total={data.total} change={onPage} />
        </>
      )}
    </section>
  );
}
