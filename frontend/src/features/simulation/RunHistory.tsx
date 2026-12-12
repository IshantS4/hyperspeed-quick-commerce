import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { DataState, Pager, timestamp } from '../../app/ui';
import type { components } from '../../types/api';
import {
  formatEngineLabel,
  formatScenarioName,
} from '../../utils/displayLabels';
import './run-history.css';

type RunPage = components['schemas']['PaginationEnvelope_SimulationRun_'];
type Run = RunPage['items'][number];

function ReplayConfig({ run, close }: { run: Run; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState('');
  const json = JSON.stringify(run.scenario, null, 2);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className="replay-config"
      aria-labelledby="replay-title"
      onClose={close}
      data-theme={document
        .querySelector('.workspace')
        ?.getAttribute('data-theme')}
    >
      <header>
        <h2 id="replay-title">
          {formatScenarioName(run.scenario?.name)} · View Config
        </h2>
        <button onClick={() => dialog.current?.close()}>Close</button>
      </header>
      <pre tabIndex={0}>{json}</pre>
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(json);
            setStatus('Copied');
          } catch {
            setStatus('Select the configuration above to copy manually.');
          }
        }}
      >
        Copy Replay Config
      </button>{' '}
      <span role="status">{status}</span>
    </dialog>,
    document.body,
  );
}

export function RunHistory({
  data,
  error,
  page,
  size,
  onPage,
  onSelect,
  compare = false,
  pending = false,
}: {
  data?: RunPage;
  error?: string;
  page: number;
  size: number;
  onPage: (page: number) => void;
  onSelect: (id: string) => void;
  compare?: boolean;
  pending?: boolean;
}) {
  const [config, show] = useState<Run>();
  const [copyStatus, setCopyStatus] = useState({ id: '', text: '' });
  async function copy(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setCopyStatus({ id, text: 'Copied' });
    } catch {
      setCopyStatus({
        id,
        text: 'Clipboard unavailable. Hover over Copy Run ID to inspect.',
      });
    }
  }
  return (
    <section className="saved-benchmarks">
      <header>
        <h2>{compare ? 'Saved Benchmark Runs' : 'Saved runs'}</h2>
        {!compare && <Link to="/analytics">Compare runs</Link>}
      </header>
      {error && (
        <DataState
          kind="error"
          compact
          title="Saved runs are unavailable"
          description="Check the API connection. Saved runs will refresh automatically."
        />
      )}
      {!data && !error && <p role="status">Loading run history…</p>}
      {data && (
        <>
          {!data.items.length && <p>No saved runs on this page.</p>}
          {data.items.map((run) => (
            <article key={run.id}>
              <div>
                <strong>{formatScenarioName(run.scenario?.name)}</strong>
                <small>
                  {timestamp(run.created_at)} ·{' '}
                  <span title={run.algorithm_version}>
                    {formatEngineLabel(run.algorithm_version)}
                  </span>
                </small>
              </div>
              <div className="run-tags">
                <span data-policy={run.mode}>
                  {run.mode === 'baseline' ? 'Baseline' : 'HyperSpeed'}
                </span>
                {run.scenario && <span>Seed #{run.scenario.random_seed}</span>}
                <span data-state={run.status}>
                  {run.status.replaceAll('_', ' ')}
                </span>
              </div>
              <div className="run-actions">
                <button
                  disabled={compare && (pending || run.status !== 'completed')}
                  onClick={() => onSelect(run.id)}
                >
                  {compare ? 'Load Into Compare' : 'Open run'}
                </button>
                <button title={run.id} onClick={() => void copy(run.id)}>
                  Copy Run ID
                </button>
                <button disabled={!run.scenario} onClick={() => show(run)}>
                  View Config
                </button>
                {copyStatus.id === run.id && (
                  <small role="status">{copyStatus.text}</small>
                )}
              </div>
            </article>
          ))}
          <Pager page={page} size={size} total={data.total} change={onPage} />
        </>
      )}
      {config && <ReplayConfig run={config} close={() => show(undefined)} />}
    </section>
  );
}
