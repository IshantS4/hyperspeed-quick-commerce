import { useCallback, useState, type FormEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { invalidate, useSnapshot } from '../../api/operationsFeed';
import { DataState, Status, requestErrorDescription } from '../../app/ui';
import { FlowButtonContent } from '../../app/FlowButtonContent';
import type { components } from '../../types/api';
import { RunHistory } from './RunHistory';
import { stopSimulationRun } from './stopRun';
import {
  LIVE_SIMULATION_SECONDS_PER_WALL_SECOND,
  liveDemandProfile,
  simulation2Request,
} from './playback';

type Request = components['schemas']['SimulationCreateRequest'];
type Run = components['schemas']['SimulationRun'];
type Mode = components['schemas']['DispatchMode'];
type Disruption = components['schemas']['DisruptionType'];
const pageSize = 10;
const defaults = {
  preset: 'default',
  name: 'Bengaluru Peak Hour — Demo',
  random_seed: 42,
  store_count: 3,
  rider_count: 30,
  orders_per_day: 2304,
  sku_count: 40,
  scenario_duration_hours: 2,
  baseline_policy: 'nearest_store_first_available_rider',
  include_demand_surge: true,
  include_rain_disruption: true,
  include_rider_shortage: false,
  include_store_stock_out: true,
} satisfies Request;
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
            {run.status === 'cancelled'
              ? <span className="pill" data-status="cancelled">Stopped</span>
              : <Status value={run.status} />}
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
            <p className="muted mono wrap">{run.id}</p>
          </div>
          <div><Link className="button" to={`/analytics?run_id=${run.id}`}>View analytics</Link></div>
          {run.scenario?.preset === 'simulation_2' && (
            <div className="filters">
              <Link to={`/live-map?run_id=${run.id}`}>Simulation 2 map</Link>
              <Link to={`/orders?run_id=${run.id}`}>Simulation 2 orders</Link>
              <Link to={`/stores?run_id=${run.id}`}>Simulation 2 stores</Link>
            </div>
          )}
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
              <button type="button" data-flow-action data-button-tone="danger" disabled={stopping} onClick={onStop}>
                <FlowButtonContent>{stopping ? 'Stopping simulation' : 'Stop simulation'}</FlowButtonContent>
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
                  disabled={!active || injecting || stopping ||
                    (type === 'demand_surge' && run.scenario?.preset === 'simulation_2')}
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

export function Simulation() {
  const [config, setConfig] = useState<Request>(defaults);
  const [interactive, setInteractive] = useState(true);
  const [starting, setStarting] = useState<Mode | 'simulation_2'>();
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
  const run = stoppedRun?.id === selectedId && detail?.data?.status !== 'cancelled'
    ? stoppedRun
    : detail?.data ?? (created?.id === selectedId ? created : undefined);

  async function launch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const simulation2 = submitter?.getAttribute('value') === 'simulation_2';
    const mode =
      submitter?.getAttribute('value') === 'baseline'
        ? 'baseline'
        : 'optimized';
    setCreateError('');
    setStarting(simulation2 ? 'simulation_2' : mode);
    try {
      const { data } = await apiClient.POST('/api/v1/simulations', {
        params: { query: { mode } },
        body: simulation2
          ? simulation2Request
          : {
          ...config,
          name: config.name.trim(),
          demand_profile: interactive
            ? liveDemandProfile(config.scenario_duration_hours ?? defaults.scenario_duration_hours)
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
    if (!run || stopping || (run.status !== 'running' && run.status !== 'queued')) return;
    const id = run.id;
    setStopping(true);
    setDisruptionError(undefined);
    try {
      setStoppedRun(await stopSimulationRun(id));
    } catch (error) {
      setDisruptionError({
        id,
        message: error instanceof Error ? error.message : 'Could not stop simulation.',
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
            <label className="interactive-option">
              <input
                type="checkbox"
                checked={interactive}
                onChange={(event) => setInteractive(event.target.checked)}
              />{' '}
              Pace run for live disruptions
            </label>
            <p className="muted">
              Baseline uses nearest eligible store and first available eligible
              rider.
            </p>
            <div className="filters">
              <button type="submit" value="simulation_2" data-flow-action data-button-tone="primary" formNoValidate disabled={!!starting}>
                <FlowButtonContent>{starting === 'simulation_2' ? 'Launching…' : 'Run Simulation 2'}</FlowButtonContent>
              </button>
              <button type="submit" value="baseline" data-flow-action disabled={!!starting}>
                <FlowButtonContent>{starting === 'baseline' ? 'Launching…' : 'Run baseline'}</FlowButtonContent>
              </button>
              <button
                type="submit"
                value="optimized"
                className="primary flow-button"
                disabled={!!starting}
              >
                <FlowButtonContent>
                  {starting === 'optimized' ? 'Launching…' : 'Run optimized'}
                </FlowButtonContent>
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
          run={run}
          loading={!!selectedId && !detail && !run}
          error={
            detail?.error ??
            (disruptionError?.id === selectedId
              ? disruptionError?.message
              : undefined)
          }
          injecting={injecting}
          onDisrupt={(type) => void disrupt(type)}
          stopping={stopping}
          onStop={() => void stopRun()}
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
