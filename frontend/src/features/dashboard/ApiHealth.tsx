import { useEffect, useState } from 'react';
import { apiClient } from '../../api/client';
import type { components } from '../../types/api';

type Health = components['schemas']['HealthResponse'];
type HealthState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; response: Health };

const dependencies = [
  ['PostgreSQL', 'postgres'],
  ['Redis', 'redis'],
  ['OSRM', 'osrm'],
] as const;

export function ApiHealth({ description }: { description: string }) {
  const [state, setState] = useState<HealthState>({ kind: 'loading' });
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void apiClient
      .GET('/api/v1/health', { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          setState(
            data ? { kind: 'ready', response: data } : { kind: 'failed' },
          );
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ kind: 'failed' });
      });
    return () => controller.abort();
  }, [refresh]);

  const header =
    state.kind === 'ready'
      ? state.response.status === 'ok'
        ? 'Operational'
        : 'Degraded'
      : state.kind === 'loading'
        ? 'Checking'
        : 'API unreachable';

  return (
    <section className="panel" aria-labelledby="health-title">
      <div className="panel-header">
        <div>
          <h2 id="health-title">Service health</h2>
          <p>{description}</p>
        </div>
        <button
          type="button"
          disabled={state.kind === 'loading'}
          onClick={() => {
            setState({ kind: 'loading' });
            setRefresh((value) => value + 1);
          }}
        >
          Refresh
        </button>
      </div>
      <div className="health-indicator" role="status">
        <span
          className="status-dot"
          data-status={
            state.kind === 'ready' ? state.response.status : state.kind
          }
        />
        {header}
        {state.kind === 'ready' && !state.response.ready && (
          <span className="text-slate-400">· Waiting for PostgreSQL</span>
        )}
      </div>
      <dl className="dependency-list">
        {dependencies.map(([label, key]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>
              {state.kind === 'ready'
                ? state.response.dependencies[key]
                : 'Unknown'}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
