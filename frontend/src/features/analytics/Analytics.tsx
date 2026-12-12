import { useCallback, useState, type FormEvent } from 'react';
import { ArrowRight, Bike, Clock3, Gauge, Package, Radio } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import {
  DataState,
  label,
  requestErrorDescription,
  timestamp,
} from '../../app/ui';
import type { components } from '../../types/api';
import { OrderTrend } from '../dashboard/OrderTrend';
import { minutes, money, quantity } from './ActivityCharts';
import { ComparisonResults } from './Comparison';
import {
  Fact,
  Metric,
  Performance,
  SimulationReport,
} from './SimulationReport';
import './analytics.css';

type Run = components['schemas']['SimulationRun'];
const loadRuns = async (signal: AbortSignal) =>
  (
    await apiClient.GET('/api/v1/simulations', {
      params: { query: { page_size: 50 } },
      signal,
    })
  ).data?.items;
const loadLive = async (signal: AbortSignal) =>
  (await apiClient.GET('/api/v1/dashboard/summary', { signal })).data;
const loadStores = async (signal: AbortSignal) =>
  (
    await apiClient.GET('/api/v1/stores', {
      params: { query: { page_size: 100 } },
      signal,
    })
  ).data;

function LiveAnalytics() {
  const summary = useSnapshot('summary', loadLive, 3_000);
  const stores = useSnapshot('stores', loadStores, 5_000);
  const data = summary?.data ?? summary?.previousData;
  const coverage = data?.active_order_count
    ? (data.sla_within_order_count / data.active_order_count) * 100
    : null;
  return (
    <>
      {summary?.error && (
        <DataState
          kind="error"
          compact
          title="Live analytics are unavailable"
          description={requestErrorDescription(
            summary.error,
            'live operations',
          )}
        />
      )}
      {!summary && (
        <DataState kind="loading" compact title="Loading live operations" />
      )}
      <div className="analytics-metric-grid">
        <Metric
          title="Active orders"
          value={quantity(data?.active_order_count)}
          detail={
            data
              ? `${data.pending_order_count} awaiting dispatch`
              : 'Awaiting live metrics'
          }
          icon={<Package size={19} />}
          tone="ink"
        />
        <Metric
          title="Average active ETA"
          value={minutes(data?.average_eta_seconds)}
          detail="Current delivery estimates"
          icon={<Clock3 size={19} />}
        />
        <Metric
          title="Orders per hour"
          value={quantity(data?.orders_per_hour)}
          detail="Recent order arrival rate"
          icon={<Gauge size={19} />}
          tone="mint"
        />
        <Metric
          title="Available riders"
          value={quantity(data?.available_rider_count)}
          detail={
            data ? `${data.busy_rider_count} working` : 'Awaiting rider status'
          }
          icon={<Bike size={19} />}
          tone="lavender"
        />
      </div>
      <Performance
        title="Within SLA"
        coverage={coverage}
        description="Share of active orders currently within their SLA window."
      >
        <Fact title="At risk" value={quantity(data?.sla_at_risk_order_count)} />
        <Fact title="Delayed" value={quantity(data?.delayed_order_count)} />
        <Fact title="Open stores" value={quantity(data?.open_store_count)} />
        <Fact
          title="Rider utilization"
          value={quantity(data?.rider_utilization_percent, '%')}
        />
      </Performance>
      <OrderTrend />
      <section className="analytics-card" data-cursor-card>
        <header className="analytics-card-heading">
          <div>
            <h2>Dark store capacity</h2>
            <p>Current fulfillment queues</p>
          </div>
        </header>
        {stores?.error && (
          <DataState
            kind="error"
            compact
            title="Store metrics are unavailable"
            description={requestErrorDescription(
              stores.error,
              'store capacity',
            )}
          />
        )}
        {stores?.data?.items.length ? (
          <div className="analytics-live-stores">
            {stores.data.items.map((store) => (
              <div key={store.id}>
                <span>{store.name}</span>
                <progress
                  aria-label={`${store.name} order load`}
                  max={store.load_capacity}
                  value={store.current_load}
                />
                <strong>
                  {store.current_load} / {store.load_capacity}
                </strong>
              </div>
            ))}
          </div>
        ) : (
          !stores?.error && (
            <p className="analytics-empty">
              {stores ? 'No dark stores reported.' : 'Loading store capacity…'}
            </p>
          )
        )}
      </section>
    </>
  );
}

function RunComparison({ run, completed }: { run?: Run; completed: Run[] }) {
  const [baseline, setBaseline] = useState('');
  const [optimized, setOptimized] = useState('');
  const [manual, setManual] = useState<{
    baseline: string;
    optimized: string;
  }>();
  const [expanded, setExpanded] = useState(false);
  const overflow = run?.scenario?.preset === 'simulation_2';
  const automaticId =
    run?.status === 'completed' && !overflow ? run.id : undefined;
  const loadComparison = useCallback(
    async (signal: AbortSignal) => {
      if (manual)
        return (
          await apiClient.GET('/api/v1/analytics/comparison', {
            params: {
              query: {
                baseline_run_id: manual.baseline,
                optimized_run_id: manual.optimized,
              },
            },
            signal,
          })
        ).data;
      if (automaticId)
        return (
          await apiClient.GET('/api/v1/simulations/{run_id}/comparison', {
            params: { path: { run_id: automaticId } },
            signal,
          })
        ).data;
    },
    [automaticId, manual],
  );
  const comparison = useSnapshot('simulation', loadComparison);
  const data = comparison?.data;
  const before = data?.baseline;
  const after = data?.optimized;
  const paceDelta = data?.delta_percent.average_delivery_time_minutes;
  const costDelta = data?.delta_percent.cost_per_order_inr;
  const slaDelta =
    before?.on_time_delivery_percent != null &&
    after?.on_time_delivery_percent != null
      ? after.on_time_delivery_percent - before.on_time_delivery_percent
      : null;
  const describe = (
    value: number | null | undefined,
    better: string,
    worse: string,
  ) =>
    value == null
      ? 'Unavailable'
      : Math.abs(value) < 0.05
        ? 'No measured change'
        : `${quantity(Math.abs(value), '%')} ${value < 0 ? better : worse}`;
  const pairs = [
    {
      title: 'Average delivery time',
      before: minutes(before?.average_delivery_time_seconds),
      after: minutes(after?.average_delivery_time_seconds),
      change: describe(paceDelta, 'faster', 'slower'),
      score: paceDelta == null ? undefined : -paceDelta,
    },
    {
      title: 'Within SLA',
      before: quantity(before?.on_time_delivery_percent, '%'),
      after: quantity(after?.on_time_delivery_percent, '%'),
      change:
        slaDelta == null
          ? 'Unavailable'
          : Math.abs(slaDelta) < 0.05
            ? 'No measured change'
            : `${slaDelta > 0 ? '+' : '−'}${quantity(Math.abs(slaDelta), ' pp')}`,
      score: slaDelta,
    },
    {
      title: 'Cost per order',
      before: money(before?.cost_per_order_inr),
      after: money(after?.cost_per_order_inr),
      change: describe(costDelta, 'lower', 'higher'),
      score: costDelta == null ? undefined : -costDelta,
    },
  ];
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setManual({ baseline, optimized });
  }
  return (
    <section className="analytics-card analytics-comparison" data-cursor-card>
      <header className="analytics-card-heading">
        <div>
          <h2>Dispatch comparison</h2>
          <p>
            Baseline and optimized runs with matching demand and disruptions
          </p>
        </div>
        <Gauge size={20} aria-hidden="true" />
      </header>
      {!comparison && (automaticId || manual) && (
        <p className="analytics-empty">Finding comparable runs…</p>
      )}
      {comparison?.error && (
        <DataState
          kind="error"
          compact
          title="Run comparison is unavailable"
          description={requestErrorDescription(
            comparison.error,
            'run comparison',
          )}
        />
      )}
      {comparison && !data && !comparison.error && (
        <p className="analytics-empty">
          {overflow
            ? 'Simulation 2 uses overflow dispatch in both modes. Its rerouting outcomes are shown in the report. Use the standard simulation for a baseline comparison.'
            : run?.status === 'running'
              ? 'An automatic comparison is available after this run finishes and has a matching completed policy.'
              : 'No matching pair is available for this selection.'}{' '}
          <Link to="/simulation">
            Open Simulation <ArrowRight size={13} />
          </Link>
        </p>
      )}
      {data && (
        <div className="analytics-comparison-grid">
          {pairs.map((pair) => (
            <article
              key={pair.title}
              className="analytics-comparison-stat"
              data-cursor-card="compact"
            >
              <h3>{pair.title}</h3>
              <strong>{pair.after}</strong>
              <span
                data-result={
                  pair.score == null || Math.abs(pair.score) < 0.05
                    ? 'neutral'
                    : pair.score > 0
                      ? 'gain'
                      : 'loss'
                }
              >
                {pair.change}
              </span>
              <p>{pair.before} baseline</p>
            </article>
          ))}
        </div>
      )}
      {!!completed.length && (
        <details className="analytics-events">
          <summary>Choose runs to compare</summary>
          <form className="analytics-compare-form" onSubmit={submit}>
            {(['baseline', 'optimized'] as const).map((policy) => (
              <label key={policy}>
                {policy === 'baseline' ? 'Baseline' : 'Optimized'}
                <select
                  required
                  value={policy === 'baseline' ? baseline : optimized}
                  onChange={(event) =>
                    (policy === 'baseline' ? setBaseline : setOptimized)(
                      event.target.value,
                    )
                  }
                >
                  <option value="">Select a completed run</option>
                  {completed
                    .filter((candidate) => candidate.mode === policy)
                    .map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {runName(candidate)} · {timestamp(candidate.created_at)}
                      </option>
                    ))}
                </select>
              </label>
            ))}
            <button type="submit">Compare runs</button>
            {manual && automaticId && (
              <button type="button" onClick={() => setManual(undefined)}>
                Use automatic match
              </button>
            )}
          </form>
        </details>
      )}
      {data && (
        <details
          className="analytics-events"
          onToggle={(event) => setExpanded(event.currentTarget.open)}
        >
          <summary>Full KPI and matched-delivery comparisons</summary>
          {expanded && <ComparisonResults data={data} loading={false} />}
        </details>
      )}
    </section>
  );
}

function runName(run: Run) {
  return `${run.scenario?.name ?? 'Simulation'} · ${run.scenario?.preset === 'simulation_2' ? 'Overflow dispatch' : label(run.mode)}`;
}

export function Analytics({ runId: linkedRunId }: { runId?: string | null }) {
  const runs = useSnapshot('simulation', loadRuns, 4_000);
  const recent = runs?.data ?? runs?.previousData ?? [];
  const [selection, setSelection] = useState<string>();
  const preferred =
    recent.find((run) => run.status === 'running') ??
    recent.find((run) => run.status === 'queued') ??
    recent.find((run) => run.status === 'completed' || (run.status === 'cancelled' && run.kpi_summary));
  const chosen = selection ?? linkedRunId ?? preferred?.id ?? 'live';
  const explicitLive = chosen === 'live';
  const selectedRun = recent.find((run) => run.id === chosen);
  const loadReport = useCallback(
    async (signal: AbortSignal) => {
      if (explicitLive) return;
      return (
        await apiClient.GET('/api/v1/simulations/{run_id}/analytics', {
          params: { path: { run_id: chosen } },
          signal,
        })
      ).data;
    },
    [chosen, explicitLive],
  );
  const isTerminal =
    selectedRun &&
    ['completed', 'cancelled', 'failed'].includes(selectedRun.status);
  const report = useSnapshot(
    'simulation',
    loadReport,
    !explicitLive && !isTerminal ? 1_000 : undefined,
  );
  const current = report?.data ?? report?.previousData;
  const status = current?.run.status ?? selectedRun?.status;
  const comparison = (
    <RunComparison
      key={chosen}
      run={current?.run ?? selectedRun}
      completed={recent.filter(
        (run) =>
          run.status === 'completed' && run.scenario?.preset !== 'simulation_2',
      )}
    />
  );
  return (
    <div className="analytics-page">
      <div className="analytics-toolbar analytics-card" data-cursor-card>
        <div className="analytics-source">
          <Radio size={17} aria-hidden="true" />
          <span>
            {explicitLive
              ? 'Live operations'
              : status === 'running'
                ? 'Simulation running'
                : status
                  ? `Simulation ${label(status)}`
                  : 'Simulation'}
          </span>
          {status === 'running' && <i aria-hidden="true" />}
        </div>
        <label className="analytics-run-selector">
          Data source
          <select
            value={chosen}
            onChange={(event) => setSelection(event.target.value)}
          >
            <option value="live">Live operations</option>
            {!explicitLive && !selectedRun && (
              <option value={chosen}>Linked simulation</option>
            )}
            {recent.map((run) => (
              <option key={run.id} value={run.id}>
                {runName(run)} · {label(run.status)} ·{' '}
                {timestamp(run.created_at)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {runs?.error && (
        <DataState
          kind="error"
          compact
          title="Run history is unavailable"
          description={requestErrorDescription(runs.error, 'run history')}
        />
      )}
      {explicitLive && (
        <>
          <LiveAnalytics />
          {comparison}
        </>
      )}
      {!explicitLive && report?.error && (
        <DataState
          kind="error"
          compact
          title="Simulation report is unavailable"
          description={requestErrorDescription(
            report.error,
            'simulation analytics',
          )}
        />
      )}
      {!explicitLive && !current && !report?.error && (
        <DataState
          kind="loading"
          compact
          title="Loading simulation analytics"
        />
      )}
      {!explicitLive && current && (
        <SimulationReport
          key={chosen}
          report={current}
          comparison={comparison}
        />
      )}
    </div>
  );
}
