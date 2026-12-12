import { memo, useEffect, useRef } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FlowButtonContent } from '../../app/FlowButtonContent';
import type { components } from '../../types/api';
import { money, simTime } from '../analytics/ActivityCharts';
import { ArenaMap } from './ArenaMap';

type Matchup = components['schemas']['ArenaMatchup'];
type Frame = components['schemas']['ArenaFrame'];
export type Playback = {
  index: number;
  elapsed: number;
  mode: 'both' | 'single' | 'review';
  paused: boolean;
};

const policies = [
  ['hyperspeed', 'HyperSpeed'],
  ['baseline', 'Nearest-first baseline'],
] as const;
const series = [
  { field: 'on_time_deliveries', title: 'On-time deliveries' },
  { field: 'waiting_orders', title: 'Orders waiting for a rider' },
  { field: 'gross_sales_inr', title: 'Modeled gross sales' },
] as const;

const ReplayCharts = memo(function ReplayCharts({
  matchup,
  frameIndex,
}: {
  matchup: Matchup;
  frameIndex: number;
}) {
  const { replay } = matchup;
  const charts = series.map(({ field, title }) => ({
    field,
    title,
    points: replay.hyperspeed.frames
      .slice(0, frameIndex + 1)
      .map((frame, index) => ({
        elapsed: frame.elapsed_seconds,
        hyperspeed: frame[field],
        baseline: replay.baseline.frames[index]?.[field] ?? 0,
      })),
  }));
  return (
    <div className="arena-chart-grid">
      {charts.map(({ field, title, points }) => (
        <section
          className="analytics-card arena-chart-card"
          key={field}
          data-cursor-card="compact"
        >
          <h3>{title}</h3>
          <div className="arena-chart" aria-label={title}>
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <LineChart
                data={points}
                accessibilityLayer
                margin={{ top: 12, left: 2, right: 15, bottom: 0 }}
              >
                <CartesianGrid
                  stroke="var(--analytics-line)"
                  vertical={false}
                />
                <XAxis
                  type="number"
                  dataKey="elapsed"
                  domain={[0, matchup.duration_seconds]}
                  ticks={[0, 900, 1800, 2700, matchup.duration_seconds]}
                  tickFormatter={simTime}
                  tick={{ fill: 'var(--analytics-muted)', fontSize: 10 }}
                />
                <YAxis
                  allowDecimals={false}
                  width={field === 'gross_sales_inr' ? 53 : 27}
                  tickFormatter={
                    field === 'gross_sales_inr'
                      ? (value: number) => `₹${(value / 1000).toFixed(1)}k`
                      : undefined
                  }
                  tick={{ fill: 'var(--analytics-muted)', fontSize: 10 }}
                />
                <Tooltip
                  labelFormatter={(value) =>
                    `${simTime(Number(value))} simulated`
                  }
                  formatter={(value) =>
                    field === 'gross_sales_inr'
                      ? money(Number(value))
                      : Number(value)
                  }
                  contentStyle={{
                    background: 'var(--analytics-surface)',
                    borderColor: 'var(--analytics-line)',
                    borderRadius: 10,
                  }}
                  labelStyle={{ color: 'var(--analytics-ink)' }}
                />
                <Line
                  dataKey="hyperspeed"
                  name="HyperSpeed"
                  type="stepAfter"
                  stroke="var(--chart-ink)"
                  strokeWidth={3}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="baseline"
                  name="Nearest-first baseline"
                  type="stepAfter"
                  stroke="var(--arena-baseline)"
                  strokeWidth={2}
                  strokeDasharray="5 3"
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      ))}
    </div>
  );
});

function LiveMetrics({ frame }: { frame: Frame }) {
  return (
    <dl className="arena-live-metrics">
      <div>
        <dt>On time</dt>
        <dd>{frame.on_time_deliveries}</dd>
      </div>
      <div>
        <dt>Delivered</dt>
        <dd>{frame.delivered_orders}</dd>
      </div>
      <div>
        <dt>In queue</dt>
        <dd>{frame.waiting_orders}</dd>
      </div>
      <div>
        <dt>Riders working</dt>
        <dd>{frame.busy_riders}</dd>
      </div>
      <div>
        <dt>Gross sales</dt>
        <dd>{money(frame.gross_sales_inr)}</dd>
      </div>
    </dl>
  );
}

export function ArenaReplay({
  matchups,
  playback,
  setPlayback,
  skip,
}: {
  matchups: Matchup[];
  playback: Playback | undefined;
  setPlayback: (playback: Playback) => void;
  skip: () => void;
}) {
  const index = playback?.index ?? 0;
  const matchup = matchups[index]!;
  const { replay } = matchup;
  const elapsed = playback?.elapsed ?? matchup.duration_seconds;
  const mode = playback?.mode ?? 'review';
  const playbackPanel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (mode === 'both')
      playbackPanel.current?.scrollIntoView({ block: 'start' });
  }, [mode]);
  const frames = replay.hyperspeed.frames;
  const upcomingFrame = frames.findIndex(
    (frame) => frame.elapsed_seconds > elapsed,
  );
  const frameIndex =
    upcomingFrame < 0 ? frames.length - 1 : Math.max(0, upcomingFrame - 1);
  const isPlaying = mode !== 'review' && !playback?.paused;
  const clock = `${simTime(elapsed)} / ${simTime(matchup.duration_seconds)}`;

  return (
    <section
      ref={playbackPanel}
      className="arena-replay"
      aria-label="Arena map playback"
    >
      <div className="analytics-card arena-playback" data-cursor-card>
        <header className="analytics-card-heading">
          <div>
            <h2>{matchup.title}</h2>
            <p>{matchup.workload}</p>
          </div>
          <span className="arena-clock" aria-label="Simulated time">
            {clock}
          </span>
        </header>
        <progress
          className="arena-progress"
          value={elapsed}
          max={matchup.duration_seconds}
          aria-label={`${matchup.title} playback progress`}
        />
        <div className="arena-playback-actions">
          <div className="analytics-segments" role="group" aria-label="Matchup">
            {matchups.map((item, target) => (
              <button
                key={item.seed}
                type="button"
                aria-pressed={index === target}
                disabled={mode !== 'review'}
                onClick={() =>
                  setPlayback({
                    index: target,
                    elapsed: item.duration_seconds,
                    mode: 'review',
                    paused: false,
                  })
                }
              >
                {item.title}
              </button>
            ))}
          </div>
          <div className="arena-transport">
            <button
              className="flow-button"
              type="button"
              onClick={() => {
                if (mode === 'review')
                  setPlayback({
                    index,
                    elapsed: 0,
                    mode: 'single',
                    paused: false,
                  });
                else if (playback)
                  setPlayback({ ...playback, paused: !playback.paused });
              }}
            >
              <FlowButtonContent>
                {mode === 'review'
                  ? 'Replay matchup'
                  : isPlaying
                    ? 'Pause'
                    : 'Resume'}
              </FlowButtonContent>
            </button>
            {mode !== 'review' && (
              <button className="flow-button" type="button" onClick={skip}>
                <FlowButtonContent>Skip to report</FlowButtonContent>
              </button>
            )}
          </div>
        </div>
      </div>
      <div
        className="arena-comparison-legend"
        aria-label="Map and chart legend"
      >
        <strong>Bengaluru · Simulated roads</strong>
        <span>
          <i className="arena-shared-line" /> Shared rider trip
        </span>
        <span>
          <i className="arena-single-line" /> Single-order trip
        </span>
        <span>
          <i className="arena-stockout-ring" /> Stockout at store
        </span>
        <span>
          <i className="arena-hyperspeed-series" /> HyperSpeed chart line
        </span>
        <span>
          <i className="arena-baseline-series" /> Baseline chart line
        </span>
      </div>
      <div className="arena-map-grid">
        {policies.map(([policy, label]) => {
          const { frames, events } = replay[policy];
          const frame = frames[frameIndex]!;
          const recent = events
            .filter((event) => event.elapsed_seconds <= elapsed)
            .slice(-3)
            .reverse();
          return (
            <section
              className="analytics-card arena-policy-map"
              key={policy}
              data-policy={policy}
              data-cursor-card
            >
              <header>
                <h3>{label}</h3>
                <span>{frame.available_riders} riders available</span>
              </header>
              <ArenaMap
                replay={replay}
                policy={policy}
                elapsed={elapsed}
                frame={frame}
              />
              <LiveMetrics frame={frame} />
              <div className="arena-event-feed">
                <h4>Dispatch activity</h4>
                {recent.length ? (
                  <ul>
                    {recent.map((event) => (
                      <li
                        key={`${event.elapsed_seconds}/${event.message}`}
                        data-event-kind={event.kind}
                      >
                        <time>{simTime(event.elapsed_seconds)}</time>
                        <span>{event.message}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>Waiting for the first dispatch decision.</p>
                )}
              </div>
            </section>
          );
        })}
      </div>
      <ReplayCharts matchup={matchup} frameIndex={frameIndex} />
    </section>
  );
}
