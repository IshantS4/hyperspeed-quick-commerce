import { RunHistory } from '../simulation/RunHistory';
import { apiClient } from '../../api/client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useSnapshot } from '../../api/operationsFeed';
import { ComparisonResults } from './Comparison';
import {
  preferredPairs,
  compareRuns,
  firstCompatible,
  type Pair,
} from './runPairs';

const runIdPattern =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

const date = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Kolkata',
});
const key = ({ b, o }: Pick<Pair, 'b' | 'o'>) => b + ':' + o;

async function history(signal: AbortSignal, auto: boolean) {
  const pairs = await preferredPairs(signal);
  const selected = auto ? await firstCompatible(pairs, signal) : null;
  return { pairs, comparison: selected?.comparison };
}
export function Analytics() {
  const [params, setParams] = useSearchParams();
  const b = params.get('b');
  const o = params.get('o');
  const auto = !(b && o);
  const loadHistory = useCallback(
    (signal: AbortSignal) => history(signal, auto),
    [auto],
  );
  const loadSelected = useCallback(
    async (signal: AbortSignal) => {
      if (b && o) return compareRuns({ b, o }, signal);
    },
    [b, o],
  );
  const result = useSnapshot('simulation', loadSelected, 30000);
  const saved = useSnapshot('simulation', loadHistory, 30000);
  const pairs = saved?.data?.pairs;
  const data = auto ? saved?.data?.comparison : result?.data;
  const error = auto ? saved?.error : result?.error;
  const active = {
    b: (!auto && b) || data?.baseline_run_id || '',
    o: (!auto && o) || data?.optimized_run_id || '',
  };
  const selected = pairs?.find((pair) => key(pair) === key(active));
  const [page, setPage] = useState(1);
  const [feedback, report] = useState('');
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const runs = useSnapshot(
    'simulation',
    useCallback(
      async (signal: AbortSignal) =>
        (
          await apiClient.GET('/api/v1/simulations', {
            params: { query: { page, page_size: 10 } },
            signal,
          })
        ).data,
      [page],
    ),
    30000,
  );
  async function loadRun(id: string) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(30000),
    ]);
    setPending(true);
    report('Checking saved comparisons…');
    try {
      const candidates = (pairs ?? (await preferredPairs(signal))).filter(
        (pair) => pair.b === id || pair.o === id,
      );
      const match = await firstCompatible(candidates, signal);
      if (controller.signal.aborted) return;
      if (!match) {
        report('No compatible completed run for the other policy yet.');
        return;
      }
      setParams({
        b: match.comparison.baseline_run_id,
        o: match.comparison.optimized_run_id,
      });
      report('');
      window.scrollTo({ top: 0 });
    } catch {
      if (!controller.signal.aborted)
        report('Comparison unavailable. Check the connection and try again.');
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }
  const loading = auto ? !saved : !result;
  return (
    <div className="stack">
      <section className="panel pair-picker">
        <div className="panel-header">
          <h2>Baseline vs. HyperSpeed</h2>
          <span className="pill" data-status="simulation">
            SIMULATION
          </span>
        </div>
        <div className="phase-content stack">
          <label>
            Saved comparisons · Bengaluru time
            <select
              disabled={!pairs?.length}
              value={selected ? key(selected) : b && o ? 'manual' : ''}
              onChange={(event) => {
                const pair = pairs?.find(
                  (item) => key(item) === event.target.value,
                );
                if (pair) setParams({ b: pair.b, o: pair.o });
                else setParams({});
              }}
            >
              {b && o && !selected && (
                <option value="manual" disabled>
                  Selected run IDs
                </option>
              )}
              <option value="">
                {!saved
                  ? 'Loading completed runs…'
                  : saved.error && !pairs?.length
                    ? 'Saved runs unavailable'
                    : !pairs?.length
                      ? 'No saved pairs'
                      : 'Preferred benchmark'}
              </option>
              {pairs?.map((pair, index) => (
                <option key={key(pair)} value={key(pair)}>
                  Seed #{pair.seed} ·{' '}
                  {Number.isFinite(Date.parse(pair.created))
                    ? date.format(new Date(pair.created))
                    : 'Saved run'}
                  {pair.measuredOrders != null
                    ? ' · ' +
                      pair.measuredOrders.toLocaleString('en-IN') +
                      ' generated orders'
                    : pair.orders != null &&
                      ' · ' +
                        pair.orders.toLocaleString('en-IN') +
                        ' base orders/day'}{' '}
                  · Pair {index + 1}
                </option>
              ))}
            </select>
          </label>
          {!auto && saved?.error && (
            <p role="alert">
              Saved runs unavailable. Check the API connection or enter run IDs
              below.
            </p>
          )}
          {!loading && !data && !error && !saved?.error && (
            <p>
              No compatible completed pair yet.{' '}
              <Link className="entity-link" to="/arena">
                Open Battle Arena
              </Link>
            </p>
          )}
          <details>
            <summary>Advanced: Enter Run IDs manually</summary>
            <form
              key={key(active)}
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                setParams({
                  b: String(form.get('b')).trim(),
                  o: String(form.get('o')).trim(),
                });
              }}
            >
              <div className="comparison-inputs">
                <label>
                  Baseline run ID
                  <input
                    required
                    name="b"
                    pattern={runIdPattern}
                    defaultValue={active.b}
                  />
                </label>
                <label>
                  Optimized run ID
                  <input
                    required
                    name="o"
                    pattern={runIdPattern}
                    defaultValue={active.o}
                  />
                </label>
              </div>
              <button type="submit" className="primary flow-button">
                Compare runs
              </button>
            </form>
          </details>
        </div>
      </section>
      {(loading || error || data) && (
        <ComparisonResults data={data} error={error} loading={loading} />
      )}
      {feedback && <p role="status">{feedback}</p>}
      <RunHistory
        compare
        pending={pending}
        page={page}
        size={10}
        onPage={setPage}
        data={runs?.data}
        error={runs?.error}
        onSelect={(id) => void loadRun(id)}
      />
    </div>
  );
}
