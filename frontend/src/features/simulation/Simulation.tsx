import { defaults, isActive } from '../../api/pairedArenaApi';
import type { useArena } from '../../state/ArenaContext';
import { InstantBattle } from './InstantBattle';
import {
  formatOrderLabel,
  formatStoreName,
  formatRiderLabel,
} from '../../utils/displayLabels';
import { useSearchParams } from 'react-router-dom';
import {
  useEffect,
  useRef,
  useCallback,
  useState,
  type FormEvent,
} from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight } from 'lucide-react';
import { apiClient } from '../../api/client';
import { invalidate, useSnapshot } from '../../api/operationsFeed';
import {
  DataState,
  Status,
  timestamp,
  requestErrorDescription,
} from '../../app/ui';
import type { components } from '../../types/api';
import { RunHistory } from './RunHistory';
import { stopSimulationRun } from './stopRun';
import {
  LIVE_SIMULATION_SECONDS_PER_WALL_SECOND,
  liveDemandProfile,
} from './playback';

type Request = components['schemas']['SimulationCreateRequest'];
type Run = components['schemas']['SimulationRun'];
type Mode = components['schemas']['DispatchMode'];
type Disruption = components['schemas']['DisruptionType'];
const pageSize = 10;
const numericFields = [
  ['random_seed', 'Random seed', 0, Number.MAX_SAFE_INTEGER],
  ['store_count', 'Stores', 1, 64],
  ['rider_count', 'Riders', 1, 1000],
  ['orders_per_day', 'Orders per day', 1, 50000],
  ['sku_count', 'SKUs', 1, 500],
  ['scenario_duration_hours', 'Duration (hours)', 1, 24],
] as const;
const schedules = [
  ['include_demand_surge', 'demand_surge', 'Demand surge'],
  ['include_rain_disruption', 'rain', 'Rain'],
  ['include_rider_shortage', 'rider_shortage', 'Rider shortage'],
  ['include_store_stock_out', 'store_stock_out', 'Store stock-out'],
] as const;

export function RunProgress({
  run,
  loading,
  error,
  injecting,
  onDisrupt,
  stopping = false,
  onStop,
}: {
  run?: Run;
  loading: boolean;
  error?: string;
  injecting: boolean;
  onDisrupt: (type: Disruption) => void;
  stopping?: boolean;
  onStop?: () => void;
}) {
  const reduce = useReducedMotion();
  const active = run?.status === 'running';
  return (
    <section className="panel">
      <div className="panel-header">
        <h2>Run progress</h2>
        {run && (
          <div className="chart-meta">
            <motion.i
              className="status-dot run-dot"
              aria-hidden="true"
              animate={
                active && !reduce ? { opacity: [1, 0.35, 1] } : { opacity: 1 }
              }
              transition={
                active && !reduce
                  ? { duration: 2, repeat: Infinity }
                  : { duration: 0 }
              }
            />
            {run.status === 'cancelled' ? (
              <span className="pill" data-status="cancelled">
                Stopped
              </span>
            ) : (
              <Status value={run.status} />
            )}
          </div>
        )}
      </div>
      {error && (
        <DataState
          kind="error"
          compact
          title="Simulation update could not complete"
          description={requestErrorDescription(error, 'simulation run')}
        />
      )}
      {loading && (
        <p className="notice" role="status">
          Loading run progress…
        </p>
      )}
      {!run && !loading && !error && (
        <p className="notice">Launch a simulation or select a saved run.</p>
      )}
      {run && (
        <div className="phase-content stack">
          <div>
            <strong>
              {run.scenario?.name ?? 'Saved run'} · {run.mode}
            </strong>
            <details>
              <summary>Run ID</summary>
              <code>{run.id}</code>
            </details>
          </div>
          <div className="run-progress">
            <progress
              aria-label="Simulation progress"
              value={run.progress_percent}
              max={100}
            />
            <strong className="mono">
              {new Intl.NumberFormat('en-IN', {
                maximumFractionDigits: 1,
              }).format(run.progress_percent)}
              %
            </strong>
          </div>
          <p className="muted">
            <span className="mono">
              {run.elapsed_seconds.toLocaleString('en-IN')}
            </span>{' '}
            simulated seconds elapsed
          </p>
          {onStop && (active || run.status === 'queued') && (
            <div>
              <button type="button" disabled={stopping} onClick={onStop}>
                {stopping ? 'Stopping simulation' : 'Stop simulation'}
              </button>
            </div>
          )}
          <div>
            <h3>Live disruptions</h3>
            <div className="filters">
              {schedules.map(([, type, name]) => (
                <button
                  key={type}
                  type="button"
                  disabled={!active || injecting || stopping}
                  onClick={() => onDisrupt(type)}
                >
                  {name}
                </button>
              ))}
            </div>
            {!active && (
              <p className="muted">
                Disruptions are available while a run is running.
              </p>
            )}
            {injecting && (
              <p className="muted" role="status">
                Sending disruption…
              </p>
            )}
          </div>
          {run.dispatch_sample && (
            <details className="saved-dispatch">
              <summary>
                Saved dispatch · {run.dispatch_sample.route.order_ids.length}{' '}
                orders
              </summary>
              <p>{formatStoreName(run.dispatch_sample.route.store_id)}</p>
              <p>{formatRiderLabel(run.dispatch_sample.route.rider_id)}</p>
              <h4>Route stops</h4>
              {run.dispatch_sample.route.stops.map((stop) => (
                <p key={stop.sequence}>
                  {stop.sequence} · {stop.stop_type} ·{' '}
                  {formatOrderLabel(stop.order_id)} ·{' '}
                  {timestamp(stop.estimated_arrival_at)}
                </p>
              ))}
              <h4>Decision reasons</h4>
              {run.dispatch_sample.decision_reasons.map((reason, i) => (
                <p key={i}>
                  <span title={reason.code}>{reason.message}</span>
                </p>
              ))}
              <h4>ETA predictions</h4>
              {run.dispatch_sample.eta_predictions.map((eta) => (
                <p key={eta.order_id}>
                  {formatOrderLabel(eta.order_id)} ·{' '}
                  {timestamp(eta.predicted_eta_at)} · {eta.eta_seconds} s
                </p>
              ))}
              <details className="saved-config">
                <summary>Full route</summary>
                <pre>{JSON.stringify(run.dispatch_sample.route, null, 2)}</pre>
              </details>
            </details>
          )}
          {!!run.disruptions?.length && (
            <div>
              <h3>Disruption log</h3>
              <ul className="reason-list">
                {run.disruptions.map((event) => {
                  const name = schedules.find(
                    ([, type]) => type === event.disruption_type,
                  )?.[2];
                  return (
                    <li key={event.id}>
                      <strong>{name}</strong> · {event.trigger} ·{' '}
                      <span className="mono">{event.starts_at_seconds} s</span>
                      <div>{event.action_taken}</div>
                      {event.adaptations.map((adaptation, index) => (
                        <div key={index} className="muted">
                          {adaptation.action_taken} ·{' '}
                          {adaptation.affected_order_count} orders affected
                          <details className="wrap">
                            <summary>
                              Affected routes and orders · Technical IDs
                            </summary>
                            <p>
                              Routes ·{' '}
                              {adaptation.affected_route_plan_ids?.join(', ') ||
                                '—'}
                            </p>
                            <p>
                              Orders ·{' '}
                              {adaptation.affected_order_ids?.join(', ') || '—'}
                            </p>
                          </details>
                        </div>
                      ))}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function Simulation({
  arena,
}: { arena?: ReturnType<typeof useArena> } = {}) {
  const [localConfig, setLocalConfig] = useState<Request>(defaults);
  const { paced, ...config } = arena?.simParams ?? {
    ...localConfig,
    paced: false,
  };
  function setConfig(next: Request) {
    if (arena) arena.setSimParams({ ...next, paced });
    else setLocalConfig(next);
  }
  const [params, setParams] = useSearchParams();
  const autoRun = params.get('autorun') === '42';
  const launched = useRef(false);
  const [interactive, setInteractive] = useState(!autoRun);
  const startPair = arena?.startPair;
  const pairedRuns = [arena?.baselineRun, arena?.optimizedRun].filter(
    (r): r is Run => !!r,
  );
  const active =
    pairedRuns.find((r) => r.status === 'running') ?? pairedRuns.find(isActive);
  const [starting, setStarting] = useState<Mode>();
  const [injecting, setInjecting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stoppedRun, setStoppedRun] = useState<Run>();
  const [createError, setCreateError] = useState('');
  const [disruptionError, setDisruptionError] = useState<{
    id: string;
    message: string;
  }>();
  const [selectedId, setSelectedId] = useState('');
  const [created, setCreated] = useState<Run>();
  const [page, setPage] = useState(1);

  const loadHistory = useCallback(
    async (signal: AbortSignal) =>
      (
        await apiClient.GET('/api/v1/simulations', {
          params: { query: { page, page_size: pageSize } },
          signal,
        })
      ).data,
    [page],
  );
  const loadRun = useCallback(
    async (signal: AbortSignal) => {
      if (!selectedId) return;
      return (
        await apiClient.GET('/api/v1/simulations/{run_id}', {
          params: { path: { run_id: selectedId } },
          signal,
        })
      ).data;
    },
    [selectedId],
  );
  const history = useSnapshot('simulation', loadHistory, 12_000);
  const detail = useSnapshot(
    'simulation',
    loadRun,
    selectedId ? 2_000 : undefined,
  );
  const run =
    stoppedRun?.id === selectedId && detail?.data?.status !== 'cancelled'
      ? stoppedRun
      : (detail?.data ?? (created?.id === selectedId ? created : undefined));

  useEffect(() => {
    if (!autoRun || launched.current || !startPair) return;
    launched.current = true;
    setParams({}, { replace: true });
    void startPair({ ...defaults, paced: false });
  }, [autoRun, startPair, setParams]);

  async function launch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter?.getAttribute('value') === 'pair' && arena) {
      setSelectedId('');
      setCreateError('');
      setPage(1);
      await arena.startPair({ ...config, name: config.name.trim(), paced });
      return;
    }
    const mode =
      submitter?.getAttribute('value') === 'baseline'
        ? 'baseline'
        : 'optimized';
    setCreateError('');
    setStarting(mode);
    try {
      const { data } = await apiClient.POST('/api/v1/simulations', {
        params: { query: { mode } },
        body: {
          ...config,
          name: config.name.trim(),
          demand_profile: interactive
            ? liveDemandProfile(
                config.scenario_duration_hours ??
                  defaults.scenario_duration_hours,
              )
            : config.demand_profile,
          simulation_seconds_per_wall_second: interactive
            ? LIVE_SIMULATION_SECONDS_PER_WALL_SECOND
            : null,
        },
      });
      if (!data) throw new Error('Simulation run is unavailable.');
      setCreated(data);
      setSelectedId(data.id);
      setPage(1);
      invalidate('simulation');
    } catch (error) {
      setCreateError(
        requestErrorDescription(
          error instanceof Error ? error.message : '',
          'simulation run',
        ),
      );
    } finally {
      setStarting(undefined);
    }
  }

  async function stopRun() {
    if (
      !run ||
      stopping ||
      (run.status !== 'running' && run.status !== 'queued')
    )
      return;
    const id = run.id;
    setStopping(true);
    setDisruptionError(undefined);
    try {
      setStoppedRun(await stopSimulationRun(id));
    } catch (error) {
      setDisruptionError({
        id,
        message:
          error instanceof Error ? error.message : 'Could not stop simulation.',
      });
    } finally {
      setStopping(false);
    }
  }

  async function disrupt(type: Disruption) {
    if (!run || run.status !== 'running') return;
    const id = run.id;
    setInjecting(true);
    setDisruptionError(undefined);
    try {
      await apiClient.POST('/api/v1/simulations/{run_id}/disruptions', {
        params: { path: { run_id: id } },
        body: { disruption_type: type },
      });
      invalidate('simulation');
    } catch (error) {
      setDisruptionError({
        id,
        message:
          error instanceof Error
            ? error.message
            : 'Could not trigger disruption.',
      });
    } finally {
      setInjecting(false);
    }
  }

  return (
    <div className="stack">
      {arena && <InstantBattle />}
      {arena && (pairedRuns.length > 0 || arena.simError) && (
        <section className="panel phase-content stack">
          <h2>Paired stress test</h2>
          <p>
            Runs execute one at a time. Live disruptions affect only the running
            simulation and can prevent comparison.
          </p>
          <div className="filters">
            {pairedRuns.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedId(r.id)}
              >
                {r.mode === 'baseline' ? 'Baseline' : 'HyperSpeed'} · {r.status}{' '}
                · {r.progress_percent.toFixed(1)}%
              </button>
            ))}
            {active && (
              <button
                type="button"
                disabled={arena.simBusy}
                onClick={() => void arena.stopActiveRuns(active.id)}
              >
                Stop Active Run
              </button>
            )}
            {pairedRuns.filter(isActive).length > 1 && (
              <button
                type="button"
                disabled={arena.simBusy}
                onClick={() => void arena.stopActiveRuns()}
              >
                Stop both runs
              </button>
            )}
          </div>
          {arena.simError && <p role="alert">{arena.simError}</p>}
          {arena.comparisonResult && (
            <p>
              Comparison ready. Open Compare Active Runs to review both
              policies.
            </p>
          )}
        </section>
      )}
      <div className="simulation-layout">
        <section className="panel">
          <div className="panel-header">
            <h2>Scenario configuration</h2>
            <span className="pill" data-status="simulation">
              SIMULATION
            </span>
          </div>
          <form
            className="form-stack phase-content"
            onSubmit={(event) => void launch(event)}
          >
            <label>
              Scenario name
              <input
                required
                maxLength={200}
                value={config.name}
                onChange={(event) =>
                  setConfig({ ...config, name: event.target.value })
                }
              />
            </label>
            <div className="scenario-fields">
              {numericFields.map(([key, title, min, max]) => (
                <label key={key}>
                  {title}
                  <input
                    type="number"
                    className="mono"
                    required
                    min={min}
                    max={max}
                    value={config[key] ?? ''}
                    onChange={(event) => {
                      const value = event.target.valueAsNumber;
                      setConfig({
                        ...config,
                        [key]: Number.isNaN(value) ? null : value,
                      });
                    }}
                  />
                </label>
              ))}
            </div>
            <fieldset>
              <legend>Scheduled disruptions</legend>
              <div className="checks">
                {schedules.map(([key, , name]) => (
                  <label key={key}>
                    <input
                      type="checkbox"
                      checked={config[key]}
                      onChange={(event) =>
                        setConfig({ ...config, [key]: event.target.checked })
                      }
                    />
                    {name}
                  </label>
                ))}
              </div>
            </fieldset>
            {arena && (
              <label className="interactive-option">
                <input
                  type="checkbox"
                  checked={paced}
                  onChange={(event) =>
                    arena.setSimParams({
                      ...config,
                      paced: event.target.checked,
                    })
                  }
                />{' '}
                Pace paired stress test for live disruptions
              </label>
            )}
            <label className="interactive-option">
              <input
                type="checkbox"
                checked={interactive}
                onChange={(event) => setInteractive(event.target.checked)}
              />{' '}
              Pace run for live disruptions (single runs)
            </label>
            <p className="muted">
              Baseline uses nearest eligible store and first available eligible
              rider.
            </p>
            <div className="filters">
              {arena && (
                <button
                  className="primary"
                  type="submit"
                  value="pair"
                  disabled={!!starting || arena.isRunningSim}
                >
                  Run paired stress test
                </button>
              )}
              <button type="submit" value="baseline" disabled={!!starting}>
                {starting === 'baseline' ? 'Launching…' : 'Run baseline'}
              </button>
              <button
                type="submit"
                value="optimized"
                className="primary flow-button"
                disabled={!!starting}
              >
                <span className="flow-button-label">
                  {starting === 'optimized' ? 'Launching…' : 'Run optimized'}
                </span>
                <span className="flow-button-arrow" aria-hidden="true">
                  <ArrowRight size={15} />
                </span>
              </button>
            </div>
            {createError && (
              <p className="error" role="alert">
                {createError}
              </p>
            )}
          </form>
        </section>
        <RunProgress
          run={
            selectedId
              ? run
              : (active ?? arena?.optimizedRun ?? arena?.baselineRun)
          }
          loading={!!selectedId && !detail && !run}
          error={
            detail?.error ??
            (disruptionError?.id === selectedId
              ? disruptionError?.message
              : undefined)
          }
          injecting={injecting || !!arena?.simBusy}
          onDisrupt={(type) =>
            selectedId ? void disrupt(type) : void arena?.injectDisruption(type)
          }
          stopping={stopping}
          onStop={selectedId ? () => void stopRun() : undefined}
        />
      </div>
      <RunHistory
        data={history?.data}
        error={history?.error}
        page={page}
        size={pageSize}
        onPage={setPage}
        onSelect={(id) => {
          setSelectedId(id);
          setDisruptionError(undefined);
        }}
      />
    </div>
  );
}
