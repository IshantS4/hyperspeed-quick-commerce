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
  const healthValue =
    state.kind === 'ready'
      ? state.response.status === 'ok'
        ? 'healthy'
        : 'degraded'
      : state.kind;

  return (
    <section
      className="panel service-health"
      aria-labelledby="health-title"
      data-health={healthValue}
    >
      <div className="panel-header">
        <div>
          <span className="section-eyebrow">PLATFORM</span>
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
          data-status={healthValue}
        />
        {header}
        {state.kind === 'ready' && !state.response.ready && (
          <span>· Waiting for PostgreSQL</span>
        )}
      </div>
      {state.kind === 'failed' && (
        <p className="service-health-error">
          Could not reach the health endpoint. Check the backend connection.
        </p>
      )}
      <dl className="dependency-list">
        {dependencies.map(([label, key]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>
              {state.kind === 'ready' ? state.response.dependencies[key] : '—'}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
