import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Bike,
  ChevronDown,
  Clock3,
  Layers3,
  IndianRupee,
  ShieldCheck,
  Swords,
  Trophy,
} from 'lucide-react';
import { apiClient } from '../../api/client';
import { FlowButtonContent } from '../../app/FlowButtonContent';
import { DataState, requestErrorDescription, timestamp } from '../../app/ui';
import type { components } from '../../types/api';
import { minutes, money, quantity } from '../analytics/ActivityCharts';
import { Metric } from '../analytics/SimulationReport';
import { ArenaReplay, type Playback } from './ArenaReplay';
import '../analytics/analytics.css';
import './battle-arena.css';

type Report = components['schemas']['ArenaReport'];
type Matchup = components['schemas']['ArenaMatchup'];
type Metrics = components['schemas']['ArenaPolicyMetrics'];
const reportKey = 'hyperspeed-arena-report-v2';

function savedReport(): Report | undefined {
  try {
    const saved = window.sessionStorage.getItem(reportKey);
    return saved ? (JSON.parse(saved) as Report) : undefined;
  } catch {
    return undefined;
  }
}

const comparisonRows: {
  key: keyof Metrics;
  title: string;
  format: (value: number | null) => string;
  prefer: 'higher' | 'lower' | 'context';
  chartTitle: string;
}[] = [
  {
    key: 'peak_waiting_orders',
    title: 'Peak orders waiting for a rider',
    chartTitle: 'Peak queue',
    format: quantity,
    prefer: 'lower',
  },
  {
    key: 'stockout_recovered_deliveries',
    title: 'Delivered after rerouting for stock',
    chartTitle: 'Stockout recoveries',
    format: quantity,
    prefer: 'higher',
  },
  {
    key: 'unfulfilled_orders',
    title: 'Unfulfilled orders',
    chartTitle: 'Unfulfilled orders',
    format: quantity,
    prefer: 'lower',
  },
  {
    key: 'orders_in_batches',
    title: 'Orders grouped into shared trips',
    chartTitle: 'Orders in shared trips',
    format: quantity,
    prefer: 'context',
  },
  {
    key: 'drops_per_dispatch',
    title: 'Planned drops per rider dispatch',
    chartTitle: 'Drops per dispatch',
    format: quantity,
    prefer: 'context',
  },
  {
    key: 'allocation_wait_p90_seconds',
    title: 'Order allocation wait (p90)',
    chartTitle: 'Allocation wait (p90)',
    format: minutes,
    prefer: 'lower',
  },
  {
    key: 'road_km_per_delivery',
    title: 'Completed road distance per delivery',
    chartTitle: 'Distance per delivery',
    format: (value) => quantity(value, ' km'),
    prefer: 'lower',
  },
  {
    key: 'operating_cost_per_delivery_inr',
    title: 'Modeled operating cost per delivery',
    chartTitle: 'Cost per delivery',
    format: money,
    prefer: 'lower',
  },
  {
    key: 'gross_sales_inr',
    title: 'Modeled gross sales',
    chartTitle: 'Modeled gross sales',
    format: money,
    prefer: 'higher',
  },
];

const chartPolicies = [
  ['hyperspeed', 'HyperSpeed'],
  ['baseline', 'Nearest-first baseline'],
] as const;

type MetricScales = ReadonlyMap<keyof Metrics, number>;

function MatchupCharts({
  matchup,
  scales,
}: {
  matchup: Matchup;
  scales: MetricScales;
}) {
  return (
    <>
      <figure className="arena-fulfillment">
        <figcaption>On-time fulfillment</figcaption>
        <div className="arena-donut-grid">
          {chartPolicies.map(([policy, label]) => {
            const metrics = matchup[policy];
            return (
              <div
                className="arena-donut-stat"
                key={policy}
                data-policy={policy}
              >
                <div className="arena-donut">
                  <div
                    className="arena-donut-ring"
                    aria-hidden="true"
                    style={
                      {
                        '--arena-fill': `${metrics.on_time_percent_of_demand}%`,
                      } as CSSProperties
                    }
                  />
                  <strong>
                    {quantity(metrics.on_time_percent_of_demand, '%')}
                  </strong>
                </div>
                <span>
                  <i aria-hidden="true" />
                  {label}
                </span>
                <small>
                  {metrics.on_time_deliveries} of {metrics.orders_received}{' '}
                  orders
                </small>
              </div>
            );
          })}
        </div>
      </figure>
      <div className="arena-metric-charts">
        {comparisonRows.map(({ key, title, chartTitle, format }) => (
          <figure
            className="arena-metric-chart"
            data-metric={key}
            key={key}
            aria-label={title}
          >
            <figcaption>{chartTitle}</figcaption>
            {chartPolicies.map(([policy, label]) => {
              const value = matchup[policy][key];
              const formatted = format(value);
              const length =
                value == null ? 0 : (value / (scales.get(key) || 1)) * 100;
              return (
                <div
                  className="arena-metric-series"
                  data-policy={policy}
                  key={policy}
                >
                  <div className="arena-metric-track" aria-hidden="true">
                    <span style={{ width: `${length}%` }} />
                  </div>
                  <strong>
                    <span className="arena-series-label">{label} </span>
                    {formatted}
                  </strong>
                </div>
              );
            })}
          </figure>
        ))}
      </div>
    </>
  );
}

function MatchupCard({
  matchup,
  scales,
}: {
  matchup: Matchup;
  scales: MetricScales;
}) {
  const { baseline, hyperspeed, matched_deliveries: matched } = matchup;
  const result =
    matchup.winner === 'hyperspeed'
      ? 'HyperSpeed win'
      : matchup.winner === 'baseline'
        ? 'Baseline win'
        : 'Tie';
  return (
    <section className="analytics-card arena-matchup" data-cursor-card>
      <header className="analytics-card-heading">
        <h2>{matchup.title}</h2>
        <span className="arena-result" data-winner={matchup.winner}>
          <Trophy size={14} aria-hidden="true" /> {result}
        </span>
      </header>
      <p className="arena-matchup-workload">{matchup.workload}</p>
      <p className="arena-matchup-meta">
        {minutes(matchup.sla_seconds)} SLA · {minutes(matchup.duration_seconds)}{' '}
        simulated · Seed {matchup.seed}
      </p>
      <MatchupCharts matchup={matchup} scales={scales} />
      <details className="arena-metric-details">
        <summary>
          View full comparison table{' '}
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="table-scroll">
          <table
            className="arena-table"
            aria-label={`${matchup.title} policy comparison`}
          >
            <thead>
              <tr>
                <th scope="col">Dispatch metric</th>
                <th scope="col">Baseline</th>
                <th scope="col">HyperSpeed</th>
              </tr>
            </thead>
            <tbody>
              {comparisonRows.map(({ key, title, format, prefer }) => {
                const before = baseline[key],
                  after = hyperspeed[key];
                const improved =
                  before != null &&
                  after != null &&
                  (prefer === 'higher'
                    ? after > before
                    : prefer === 'lower' && after < before);
                return (
                  <tr key={key}>
                    <th scope="row">{title}</th>
                    <td>{format(before)}</td>
                    <td className={improved ? 'arena-improved' : undefined}>
                      {format(after)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
      <ul className="arena-observations">
        {matchup.observations.map((line) => (
          <li key={line}>{line}</li>
        ))}
        {matched.delivered_order_count > 0 && (
          <li>
            Across {matched.delivered_order_count} orders both policies
            delivered, mean delivery time was{' '}
            {quantity(matched.baseline.average_delivery_time_minutes, ' min')}{' '}
            for the baseline and{' '}
            {quantity(matched.optimized.average_delivery_time_minutes, ' min')}{' '}
            for HyperSpeed.
          </li>
        )}
      </ul>
    </section>
  );
}

function ArenaResults({ report }: { report: Report }) {
  const { summary, matchups } = report;
  const scales: MetricScales = new Map(
    comparisonRows.map(({ key }) => [
      key,
      Math.max(
        ...matchups.flatMap(({ baseline, hyperspeed }) => [
          baseline[key] ?? 0,
          hyperspeed[key] ?? 0,
        ]),
      ),
    ]),
  );
  const extraOnTime = summary.hyperspeed_on_time - summary.baseline_on_time;
  const baselineSales = matchups.reduce(
    (total, item) => total + item.baseline.gross_sales_inr,
    0,
  );
  const hyperspeedSales = matchups.reduce(
    (total, item) => total + item.hyperspeed.gross_sales_inr,
    0,
  );
  const salesChange = hyperspeedSales - baselineSales;
  const summaryTitle =
    summary.hyperspeed_wins > summary.baseline_wins
      ? 'HyperSpeed led on on-time fulfillment'
      : summary.baseline_wins > summary.hyperspeed_wins
        ? 'The baseline led on on-time fulfillment'
        : 'The matchups finished level';

  return (
    <>
      <div className="analytics-metric-grid">
        <Metric
          title="HyperSpeed wins"
          value={`${summary.hyperspeed_wins} / ${matchups.length}`}
          detail="Scored by orders delivered on time"
          icon={<Trophy size={19} />}
          tone="ink"
        />
        <Metric
          title="Change in on-time orders"
          value={extraOnTime > 0 ? `+${extraOnTime}` : quantity(extraOnTime)}
          detail={`${summary.hyperspeed_on_time} HyperSpeed · ${summary.baseline_on_time} baseline`}
          icon={<ShieldCheck size={19} />}
        />
        <Metric
          title="HyperSpeed orders grouped"
          value={quantity(summary.hyperspeed_batched_orders)}
          detail={`${summary.baseline_batched_orders} grouped by the baseline`}
          icon={<Layers3 size={19} />}
          tone="mint"
        />
        <Metric
          title="Change in modeled gross sales"
          value={`${salesChange > 0 ? '+' : ''}${money(salesChange)}`}
          detail={`${money(hyperspeedSales)} HyperSpeed · ${money(baselineSales)} baseline`}
          icon={<IndianRupee size={19} />}
          tone="lavender"
        />
      </div>
      <section
        className="analytics-card analytics-performance arena-report"
        id="arena-report"
        data-cursor-card
      >
        <div className="arena-report-score">
          <Swords size={24} aria-hidden="true" />
          <strong>
            {summary.hyperspeed_wins}–{summary.baseline_wins}
          </strong>
          <span>
            HyperSpeed · Baseline
            {summary.ties > 0 ? ` · ${summary.ties} tied` : ''}
          </span>
        </div>
        <div className="analytics-performance-copy">
          <h2>Final report</h2>
          <h3>{summaryTitle}</h3>
          <p>
            HyperSpeed met the SLA on {summary.hyperspeed_on_time} of{' '}
            {summary.total_demand} orders. The baseline met it on{' '}
            {summary.baseline_on_time} of the same {summary.total_demand}{' '}
            orders.
          </p>
          <div className="arena-report-details">
            <div>
              <h4>Fleet overload</h4>
              <p>
                HyperSpeed grouped {summary.hyperspeed_batched_orders} orders
                into shared trips using the same rider limits. Three riders
                stopped accepting new work during the disruption and could
                finish trips already underway.
              </p>
              <ul>
                {matchups.map(({ title, seed, hyperspeed, baseline }) => (
                  <li key={seed}>
                    {title} peaked at {hyperspeed.peak_waiting_orders} orders
                    waiting versus {baseline.peak_waiting_orders} for the
                    baseline. The 90th-percentile allocation wait was{' '}
                    {minutes(hyperspeed.allocation_wait_p90_seconds)} versus{' '}
                    {minutes(baseline.allocation_wait_p90_seconds)}.
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Stock unavailability</h4>
              <p>
                Both policies required the assigned store to have the whole
                basket. HyperSpeed weighed store load, rider position, and
                delivery deadlines when selecting assignments.
              </p>
              {matchups
                .filter(({ replay }) =>
                  replay.hyperspeed.events.some(
                    ({ kind }) => kind === 'stockout',
                  ),
                )
                .map(({ seed, hyperspeed, baseline, replay }) => (
                  <div key={seed}>
                    <p>
                      {
                        replay.hyperspeed.events.find(
                          ({ kind }) => kind === 'stockout',
                        )?.message
                      }
                    </p>
                    <p>
                      HyperSpeed delivered{' '}
                      {hyperspeed.stockout_recovered_deliveries} orders after
                      assigning them to another store while the closest store
                      lacked stock. The baseline delivered{' '}
                      {baseline.stockout_recovered_deliveries} such orders.
                    </p>
                    <p>
                      {
                        replay.hyperspeed.events.find(
                          ({ kind }) => kind === 'reroute',
                        )?.message
                      }
                    </p>
                  </div>
                ))}
            </div>
            <div>
              <h4>Delivered basket value</h4>
              <p>
                Delivered baskets generated {money(hyperspeedSales)} in modeled
                gross sales for HyperSpeed and {money(baselineSales)} for the
                baseline. Each policy used the same fixed basket prices. Sales
                reflect completed deliveries before costs.
              </p>
              <ul>
                {matchups.map(({ title, seed, hyperspeed, baseline }) => (
                  <li key={seed}>
                    {title} generated {money(hyperspeed.gross_sales_inr)} versus{' '}
                    {money(baseline.gross_sales_inr)} for the baseline, with
                    modeled operating cost of{' '}
                    {money(hyperspeed.operating_cost_per_delivery_inr)} versus{' '}
                    {money(baseline.operating_cost_per_delivery_inr)} per
                    delivery.
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <time dateTime={report.completed_at}>
            Measured {timestamp(report.completed_at)} IST
          </time>
        </div>
      </section>
      <div className="arena-matchups">
        {matchups.map((matchup) => (
          <MatchupCard key={matchup.seed} matchup={matchup} scales={scales} />
        ))}
      </div>
    </>
  );
}

export function BattleArena() {
  const [report, setReport] = useState<Report | undefined>(savedReport);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [playback, setPlayback] = useState<Playback>();
  const request = useRef<AbortController>(null);
  useEffect(() => () => request.current?.abort(), []);
  const playing = !!playback && playback.mode !== 'review' && !playback.paused;
  useEffect(() => {
    if (!playing || !report) return;
    let lastTick = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const delta = Math.min(now - lastTick, 100);
      lastTick = now;
      setPlayback((current) => {
        if (!current || current.mode === 'review' || current.paused)
          return current;
        const matchup = report.matchups[current.index]!;
        // Give decisions and deliveries most of the playback time, then fast-forward the quiet tail.
        const rate = current.elapsed < 2100 ? 0.36 : 1.8;
        const elapsed = Math.min(
          current.elapsed + delta * rate,
          matchup.duration_seconds,
        );
        if (elapsed < matchup.duration_seconds) return { ...current, elapsed };
        if (
          current.mode === 'both' &&
          current.index + 1 < report.matchups.length
        )
          return { ...current, index: current.index + 1, elapsed: 0 };
        return { ...current, elapsed, mode: 'review' };
      });
    }, 40);
    return () => window.clearInterval(timer);
  }, [playing, report]);

  function skipToReport() {
    setPlayback((current) => {
      if (!current || !report) return current;
      return {
        ...current,
        elapsed: report.matchups[current.index]!.duration_seconds,
        mode: 'review',
        paused: false,
      };
    });
  }

  async function benchmark() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setRunning(true);
    setError('');
    try {
      const { data } = await apiClient.POST('/api/v1/arena/benchmark', {
        params: {
          query: {
            previous_surge_seed: report?.matchups[0]?.seed,
            previous_pressure_seed: report?.matchups[1]?.seed,
          },
        },
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(25_000),
        ]),
      });
      if (!data) throw new Error('Arena results are unavailable');
      if (!controller.signal.aborted) {
        setReport(data);
        setPlayback({ index: 0, elapsed: 0, mode: 'both', paused: false });
        try {
          window.sessionStorage.setItem(reportKey, JSON.stringify(data));
        } catch {
          /* Results still render. */
        }
      }
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(
          failure instanceof Error ? failure.message : 'Arena benchmark failed',
        );
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setRunning(false);
    }
  }

  return (
    <div className="analytics-page battle-arena" aria-busy={running}>
      <section className="analytics-card arena-intro" data-cursor-card>
        <div>
          <h2>HyperSpeed vs. nearest-first dispatch</h2>
          <p>
            Run a peak-hour surge and a stock-and-fleet disruption. Each matchup
            uses the same orders, roads, inventory, rider limits, and SLA for
            both policies.
          </p>
          <p className="arena-method">
            Arena randomly draws from demo workloads selected for a measured
            HyperSpeed win. Both policies are rerun for every draw.
          </p>
        </div>
        <button
          className="primary flow-button"
          type="button"
          disabled={running || playback?.mode === 'both'}
          onClick={() => void benchmark()}
        >
          <FlowButtonContent>
            {running || playback?.mode === 'both'
              ? 'Running both matchups…'
              : report
                ? 'Run new matchups'
                : 'Run both matchups'}
          </FlowButtonContent>
        </button>
      </section>
      {running && (
        <DataState
          kind="loading"
          title="Running both Arena simulations"
          description="Measuring each workload under both dispatch policies."
        />
      )}
      {error && (
        <DataState
          kind="error"
          title="Arena benchmark failed"
          description={requestErrorDescription(error, 'Arena results')}
        />
      )}
      {!!report && !running && (
        <>
          <ArenaReplay
            matchups={report.matchups}
            playback={playback}
            setPlayback={setPlayback}
            skip={skipToReport}
          />
          {playback?.mode !== 'both' && <ArenaResults report={report} />}
        </>
      )}
      {!report && !running && (
        <div className="arena-matchups">
          <section
            className="analytics-card arena-preview"
            data-cursor-card="compact"
          >
            <Clock3 size={20} aria-hidden="true" />
            <h2>Peak-hour surge</h2>
            <p>See how much of a rush each policy delivers by its deadline.</p>
          </section>
          <section
            className="analytics-card arena-preview"
            data-cursor-card="compact"
          >
            <Bike size={20} aria-hidden="true" />
            <h2>Stock and fleet pressure</h2>
            <p>
              See how dispatch adapts when a store loses stock and riders become
              unavailable.
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
