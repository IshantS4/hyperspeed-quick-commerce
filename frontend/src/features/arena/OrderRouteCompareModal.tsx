import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../../api/client';
import type { Run } from '../../api/pairedArenaApi';
import { formatOrderLabel } from '../../utils/displayLabels';
import {
  road,
  point,
  savedLegs,
  type Leg,
  type Point,
} from '../../utils/roadRouting';
import type { Row, Side } from './orderComparison';
import { DecisionBreakdown, MapLegend, RouteStats } from './DecisionBreakdown';
import { Policy } from './Scoreboard';
import { locations, RouteMap, type Clock } from './RouteMap';
import './routes.css';

export type Replay = {
  side: Side;
  start?: Point;
  originLabel?: string;
  pickup?: Leg;
  delivery?: Leg;
};
async function loadReplay(
  side: Side | undefined,
  run: Run,
  signal: AbortSignal,
): Promise<Replay | undefined> {
  if (!side) return;
  const { order, store, customer } = side;
  if (!store) return { side };
  if (
    !order.assigned_store_id ||
    !order.assigned_rider_id ||
    order.status === 'cancelled'
  )
    return {
      side,
      delivery: {
        source: 'Nearest store reference',
        points: [store, customer],
      },
    };
  let route = run.dispatch_sample?.route;
  if (!route?.order_ids.includes(order.id)) route = undefined;
  if (!side.delivered && !route) {
    const snapshot = await apiClient
      .GET('/api/v1/simulations/{run_id}/operations', {
        params: { path: { run_id: run.id } },
        signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
      })
      .catch(() => null);
    route = snapshot?.data?.routes.find(
      (r) => r.id === order.route_plan_id && r.order_ids.includes(order.id),
    );
  }
  if (signal.aborted) return;
  const saved = savedLegs(route, store, customer);
  const initial = run.scenario?.riders.find(
    (r) => r.rider_id === order.assigned_rider_id,
  )?.location;
  const recorded = saved.pickup?.[0] ?? saved.origin;
  const start = recorded ?? side.previous ?? (initial && point(initial));
  const [pickup, delivery] = await Promise.all([
    start ? road(start, store, saved.pickup) : undefined,
    road(store, customer, saved.delivery),
  ]);
  return {
    side,
    start,
    originLabel: recorded
      ? 'Recorded rider start'
      : side.previous
        ? 'Start inferred from prior drop-off'
        : initial
          ? 'Scenario rider start'
          : undefined,
    pickup,
    delivery,
  };
}
function Panel({
  replay,
  optimized,
  transfer,
  progress,
}: {
  replay?: Replay;
  optimized: boolean;
  transfer: boolean;
  progress: Clock;
}) {
  const side = replay?.side;
  const reference = replay?.delivery?.source === 'Nearest store reference';
  const legs = [replay?.pickup, replay?.delivery].filter(
    (leg): leg is Leg => !!leg,
  );
  const sources = [...new Set(legs.map((l) => l.source))];
  return (
    <section className="arena-side" data-optimized={optimized}>
      <Policy optimized={optimized}>
        <span>
          {transfer && <span className="arena-judge">Store Transferred</span>}
          {side?.batched && <span className="arena-chip">Batched</span>}
        </span>
      </Policy>
      {side && replay ? (
        <>
          <RouteMap replay={replay} progress={progress} />
          <RouteStats replay={replay} />
          <p>
            {sources.join(' · ') || 'Store location unavailable'}
            {replay.originLabel && ' · ' + replay.originLabel}
            {!reference && !replay.start && ' · Pickup unavailable'}
          </p>
        </>
      ) : (
        <p>Order absent from this run.</p>
      )}
    </section>
  );
}

export function OrderRouteCompareModal({
  row,
  baseline,
  optimized,
  close,
}: {
  row: Row;
  baseline: Run;
  optimized: Run;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [routes, setRoutes] = useState<(Replay | undefined)[]>();
  const [speed, setSpeed] = useState(1);
  const [progress] = useState<Clock>(() => ({
    bounds: [],
    fraction: 0,
    listeners: new Set(),
  }));
  const [iteration, restart] = useState(0);
  const playable = routes?.some(
    (r) => r?.delivery && r.delivery.source !== 'Nearest store reference',
  );
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const controller = new AbortController();
    void Promise.all([
      loadReplay(row.a, baseline, controller.signal),
      loadReplay(row.b, optimized, controller.signal),
    ]).then((result) => {
      if (!controller.signal.aborted) {
        progress.bounds = result.flatMap((r) => (r ? locations(r) : []));
        setRoutes(result);
      }
    });
    return () => {
      controller.abort();
      element.close();
    };
  }, [row, baseline, optimized, progress]);
  useEffect(() => {
    if (!playable) return;
    let previous = performance.now(),
      frame = 0;
    function tick(now: number) {
      progress.fraction = Math.min(
        1,
        progress.fraction + (Math.max(0, now - previous) * speed) / 10000,
      );
      previous = now;
      progress.listeners.forEach((draw) => draw());
      if (progress.fraction < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playable, iteration, speed, progress]);
  return (
    <dialog
      className="route-dialog"
      ref={dialog}
      onCancel={close}
      aria-labelledby="route-title"
    >
      <header className="arena-line">
        <div>
          <h2 id="route-title">
            {formatOrderLabel(row.id, row.index)} · Route comparison
          </h2>
          <p>
            Simulated road-route replay · Planned paths can extend beyond
            cutoff.
          </p>
        </div>
        <div className="arena-actions">
          <button
            disabled={!playable}
            onClick={() => {
              progress.fraction = 0;
              restart((n) => n + 1);
            }}
          >
            Replay
          </button>
          {[1, 2].map((n) => (
            <button
              key={n}
              disabled={!playable}
              aria-pressed={speed === n}
              onClick={() => setSpeed(n)}
            >
              {n}x
            </button>
          ))}
          <button onClick={close}>Close ×</button>
        </div>
      </header>
      <DecisionBreakdown
        row={row}
        baseline={baseline}
        optimized={optimized}
        routes={routes}
      />
      <MapLegend />
      {routes ? (
        <div className="arena-split">
          {[false, true].map((right, i) => (
            <Panel
              key={i}
              replay={routes[i]}
              optimized={right}
              transfer={
                right && row.transfer && !!row.a?.order.assigned_store_id
              }
              progress={progress}
            />
          ))}
        </div>
      ) : (
        <p role="status">Loading road routes…</p>
      )}
    </dialog>
  );
}
