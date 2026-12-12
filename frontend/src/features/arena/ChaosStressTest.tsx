import { useState } from 'react';
import { GeneratedTotal } from '../analytics/GeneratedTotal';
import { StoreTransferAlertsTab } from './StoreTransferAlertsTab';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import {
  isActive,
  stopAllActiveRuns,
  type Run,
} from '../../api/pairedArenaApi';
import { useArena } from '../../state/ArenaContext';
import { Metric, Policy, DeltaBadge, minutes } from './Scoreboard';
import { disruptions, Log, ProofDrawer, Sample } from './ProofDrawer';

async function activeRuns(signal: AbortSignal) {
  const runs = new Map<string, Run>();
  for (const status of ['running', 'queued'] as const) {
    for (let page = 1; ; page++) {
      const { data } = await apiClient.GET('/api/v1/simulations', {
        params: { query: { page, page_size: 100, status } },
        signal,
      });
      if (!data) throw new Error('Queue unavailable');
      for (const run of data.items) if (isActive(run)) runs.set(run.id, run);
      if (!data.items.length || page * data.page_size >= data.total) break;
    }
  }
  return [...runs.values()];
}

export function QueueControl() {
  const { baselineRun, optimizedRun, simBusy, stopActiveRuns, quick } =
    useArena();
  const snapshot = useSnapshot('simulation', activeRuns, 10000);
  const [stopping, setStopping] = useState(false);
  const [failed, setFailed] = useState(false);
  const others =
    snapshot?.data?.filter(
      (run) =>
        run.id !== baselineRun?.id &&
        run.id !== optimizedRun?.id &&
        run.id !== quick.baselineRun?.id &&
        run.id !== quick.optimizedRun?.id,
    ) ?? [];
  const active = [
    baselineRun,
    optimizedRun,
    quick.baselineRun,
    quick.optimizedRun,
  ].filter(isActive);
  if (!active.length && !others.length && !failed) return null;
  async function stop() {
    setStopping(true);
    setFailed(false);
    try {
      const [, results] = await Promise.all([
        stopActiveRuns(),
        stopAllActiveRuns(others),
        quick.stopActiveRuns(),
      ]);
      setFailed(results.some((r) => r.status === 'rejected'));
    } finally {
      setStopping(false);
    }
  }
  return (
    <div className="arena-line arena-hint">
      <strong>
        {active.length + others.length} running or queued
        {others.length
          ? ' · Includes ' + others.length + ' outside this pair'
          : ''}
      </strong>
      {failed && (
        <span role="alert">
          A stop could not be confirmed. Check saved runs.
        </span>
      )}
      {others.length > 0 && active.length > 0 && !quick.isRunningSim && (
        <button
          disabled={simBusy || quick.simBusy || stopping}
          onClick={() => void stopActiveRuns()}
        >
          Stop this pair only
        </button>
      )}
      <button
        className="arena-stop"
        disabled={simBusy || quick.simBusy || stopping}
        onClick={() => void stop()}
      >
        {stopping ? 'Stopping…' : 'Stop Running / Clear Queue'}
      </button>
    </div>
  );
}

export function StressScore({
  mode,
  small = false,
}: {
  mode: 'baseline' | 'optimized';
  small?: boolean;
}) {
  const state = useArena();
  const { baselineRun, optimizedRun, comparisonResult } = small
    ? state.quick
    : state;
  const optimized = mode === 'optimized';
  const run = optimized ? optimizedRun : baselineRun;
  const live = run?.status === 'running' ? run.live_metrics : null;
  const metrics = comparisonResult?.[mode] ?? run?.kpi_summary;
  const delta = optimized ? comparisonResult?.delta_percent : undefined;
  const avg = live
    ? live.average_delivery_time_seconds == null
      ? null
      : live.average_delivery_time_seconds / 60
    : metrics?.average_delivery_time_minutes;
  const sla = live
    ? live.on_time_delivery_percent
    : metrics?.on_time_delivery_percent;
  const cost = metrics?.cost_per_order_inr;
  const delivered =
    live?.delivered_order_count ?? metrics?.delivered_order_count;
  const final = run?.status === 'completed' && metrics;
  return (
    <section className="arena-side" data-optimized={optimized}>
      <Policy optimized={optimized}>
        {final && (
          <GeneratedTotal
            metrics={final}
            daily={run.scenario?.orders_per_day}
            duration={run.scenario?.simulation_day_seconds}
          />
        )}
        <span className="arena-chip">{run?.status ?? 'Ready'}</span>
      </Policy>
      {run && (
        <>
          <progress
            max={100}
            value={run.progress_percent}
            aria-label={mode + ' progress'}
          />
          <p>
            Seed #{run.scenario?.random_seed ?? '—'} ·{' '}
            {run.progress_percent.toFixed(1)}% ·{' '}
            {run.elapsed_seconds.toLocaleString('en-IN')} simulated seconds
          </p>
        </>
      )}
      <div className="arena-tiles">
        <Metric label="Avg delivery time" value={minutes(avg)}>
          <DeltaBadge value={delta?.average_delivery_time_minutes} lower />
        </Metric>
        <Metric
          label="On-time SLA"
          value={sla == null ? '—' : sla.toFixed(1) + '%'}
        >
          <DeltaBadge value={delta?.on_time_delivery_percent} />
        </Metric>
        <Metric
          label="Delivered / Undelivered"
          value={
            (delivered ?? '—') +
            ' / ' +
            (live ? '—' : (metrics?.undelivered_order_count ?? '—'))
          }
        >
          {final && <GeneratedTotal metrics={final} />}
          <DeltaBadge value={delta?.delivered_order_count} />
        </Metric>
        <Metric
          label="Cost / order"
          value={cost == null ? '—' : '₹' + cost.toFixed(2)}
        >
          <DeltaBadge value={delta?.cost_per_order_inr} lower />
        </Metric>
      </div>
      {live && (
        <p>
          {live.pending_order_count} pending · Cost uses the latest saved
          checkpoint.
        </p>
      )}
      {!small && (
        <>
          <h3>Route &amp; Batch Sample</h3>
          <Sample run={run} />
          <h3>Disruption Adaptation Log</h3>
          <Log run={run} />
        </>
      )}
    </section>
  );
}
export function ChaosStressTest() {
  const {
    clearBattle,
    simParams: params,
    setSimParams: set,
    startPair,
    loadSaved,
    isRunningSim,
    loadingSaved,
    simError,
    simBusy,
    baselineRun,
    optimizedRun,
    injectDisruption,
    isSaved,
  } = useArena();
  const running = [baselineRun, optimizedRun].find(
    (r) => r?.status === 'running',
  );
  const canInject =
    running?.scenario?.simulation_seconds_per_wall_second != null &&
    !simBusy &&
    !!optimizedRun &&
    !!baselineRun;
  return (
    <>
      <form
        className="arena-surface arena-controls"
        onSubmit={(e) => {
          e.preventDefault();
          void startPair({ ...params, scenario_duration_hours: 24 });
        }}
      >
        <fieldset disabled={isRunningSim} className="arena-actions">
          {(
            [
              ['random_seed', 'Seed', 0, Number.MAX_SAFE_INTEGER],
              ['store_count', 'Stores', 1, 64],
              ['rider_count', 'Riders', 1, 1000],
            ] as const
          ).map(([key, label, min, max]) => (
            <label key={key}>
              {label}
              <input
                required
                type="number"
                min={min}
                max={max}
                value={params[key] ?? ''}
                onChange={(e) =>
                  set({
                    ...params,
                    [key]:
                      e.target.value === '' ? null : e.target.valueAsNumber,
                  })
                }
              />
            </label>
          ))}
          <button
            type="button"
            onClick={() =>
              set({
                ...params,
                random_seed: Math.floor(Math.random() * 100000),
              })
            }
          >
            Randomize
          </button>
          <label>
            Base orders/day
            <select
              value={params.orders_per_day ?? 2000}
              onChange={(e) =>
                set({ ...params, orders_per_day: Number(e.target.value) })
              }
            >
              {[1000, 2000, 3000].map((n) => (
                <option key={n} value={n}>
                  {n.toLocaleString('en-IN')}
                </option>
              ))}
            </select>
          </label>
          {disruptions.map(([key, , label]) => (
            <label className="arena-check" key={key}>
              <input
                type="checkbox"
                checked={params[key]}
                onChange={(e) => set({ ...params, [key]: e.target.checked })}
              />
              {label}
            </label>
          ))}
        </fieldset>
        <div className="arena-line">
          <div>
            <label className="arena-check">
              <input
                disabled={isRunningSim}
                type="checkbox"
                checked={params.paced}
                onChange={(e) => set({ ...params, paced: e.target.checked })}
              />
              Pace run for live disruptions
            </label>
            <p>
              Fast mode skips playback delays. Enable pacing for mid-run clicks.
            </p>
          </div>
          <div className="arena-actions">
            <button type="button" onClick={() => void clearBattle()}>
              Clear Battle / Reset
            </button>
            <button className="arena-primary" disabled={isRunningSim}>
              Start Paired Stress Test
            </button>
            <button
              type="button"
              disabled={isRunningSim}
              onClick={() => void loadSaved()}
            >
              {loadingSaved
                ? 'Loading saved results…'
                : 'Load Saved Seed-42 Results'}
            </button>
          </div>
        </div>
        <div className="arena-actions">
          {disruptions.map(([, type, label]) => (
            <button
              key={type}
              type="button"
              disabled={!canInject}
              onClick={() => void injectDisruption(type)}
            >
              {type === 'rain' ? 'Inject Heavy Rain' : label}
            </button>
          ))}
          <p>
            Runs execute in sequence. Live changes affect only the running
            policy and can prevent comparison.
          </p>
        </div>
        {isSaved && (
          <strong>
            Saved Seed-42 results · Controls above apply to the next run.
          </strong>
        )}
        {simError && <p role="alert">{simError}</p>}
      </form>
      <div className="arena-split">
        <StressScore mode="baseline" />
        <StressScore mode="optimized" />
      </div>
      <StoreTransferAlertsTab
        key={baselineRun?.id + ':' + optimizedRun?.id}
        baseline={baselineRun}
        optimized={optimizedRun}
        stress
      />
      <ProofDrawer key={baselineRun?.id ?? 'empty'} />
    </>
  );
}
