import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { invalidate } from '../../api/operationsFeed';
import { dispatch, type Order, type Run } from '../../api/pairedArenaApi';
import { useArena } from '../../state/ArenaContext';
import { formatOrderLabel, formatSkuName } from '../../utils/displayLabels';
import { MapCanvas, type MapSelection } from '../live-map/MapCanvas';
import { ExplainabilityDrawer } from './ExplainabilityDrawer';
import { FocusOverlay } from './FocusOverlay';
import { groupOrders, towerOrders, useFocus, type Filter } from './towerOrders';
import { useBattlePair, useLiveSource, useRunSource } from './towerSources';
import './ops.css';

const layers = [
  'Geo-Grid',
  'Stores',
  'All Riders',
  'Routes',
  'Traffic',
] as const;
const ignore = () => {};
export function sla(deadline: string, now: number) {
  const seconds = Math.ceil((Date.parse(deadline) - now) / 1000);
  if (!Number.isFinite(seconds)) return { tone: '', label: 'No deadline' };
  if (seconds <= 0) return { tone: 'late', label: 'SLA Expired' };
  const n = seconds;
  return {
    tone: seconds <= 300 ? 'soon' : 'safe',
    label: Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0') + ' left',
  };
}

export function OperationsTower() {
  const [query] = useSearchParams();
  const runId = query.get('run_id') || undefined,
    orderId = query.get('order_id') || undefined;
  return <Tower key={runId + '|' + orderId} runId={runId} orderId={orderId} />;
}
function Tower({ runId, orderId }: { runId?: string; orderId?: string }) {
  const { battle } = useArena();
  const { pair, loading, error: restoreError } = useBattlePair(battle, runId);
  const [choice, setChoice] = useState<'live' | 'battle' | undefined>(
    orderId && !runId ? 'live' : undefined,
  );
  const live = choice ? choice === 'live' : !runId && !loading && !pair;
  const [policy, setPolicy] = useState<Run['mode']>();
  const before = useRunSource(pair?.baselineRun, !live);
  const after = useRunSource(pair?.optimizedRun, !live);
  const initial =
    runId && pair?.baselineRun?.id === runId
      ? 'baseline'
      : runId && pair?.optimizedRun?.id === runId
        ? 'optimized'
        : !pair?.optimizedRun ||
            ((after?.source?.run ?? pair.optimizedRun).status === 'queued' &&
              pair.baselineRun)
          ? 'baseline'
          : 'optimized';
  const mode = policy ?? (live ? 'optimized' : initial);
  const queue = useLiveSource(live, !runId ? orderId : undefined);
  const snapshot = live ? queue : mode === 'baseline' ? before : after;
  const source = snapshot?.source;
  const data = source?.data;
  const run =
    source?.run ??
    (mode === 'baseline' ? pair?.baselineRun : pair?.optimizedRun);
  const inspected = live ? undefined : (run?.id ?? runId);
  const [filter, setFilter] = useState<Filter>();
  const [picked, pick] = useState(orderId);
  const [extra, setExtra] = useState<MapSelection>();
  const [open, setOpen] = useState(!!orderId || !!runId);
  const [overview, fit] = useState(0);
  const [shown, setShown] = useState({
    'Geo-Grid': false,
    Stores: true,
    'All Riders': false,
    Routes: true,
    Traffic: false,
  });
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof dispatch>>>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const rows = useMemo(
    () => towerOrders(source, live ? plan : undefined),
    [source, plan, live],
  );
  const { groups, active, card, visible, batched } = groupOrders(
    rows,
    filter,
    picked,
  );
  const order = card?.order;
  const selection = extra ?? { kind: 'order' as const, id: order?.id ?? '' };
  const focus = useFocus(card, source);
  const eligible = live
    ? rows
        .filter(
          (r) =>
            !r.hasRider &&
            ['placed', 'accepted', 'picking', 'ready_for_dispatch'].includes(
              r.order.status,
            ),
        )
        .map((r) => r.order)
    : [];
  const mapData = useMemo(
    () =>
      data && {
        ...data,
        orders: [],
        routes: [],
        stores: [],
        service_areas: [],
        riders: shown['All Riders']
          ? data.riders.filter((r) => r.id !== order?.assigned_rider_id)
          : [],
      },
    [data, shown, order?.assigned_rider_id],
  );
  const stores = data?.stores.filter(
    (s) =>
      s.id === focus?.storeId ||
      (shown.Stores && (overview || !focus?.diagnostic)),
  );
  function choose(id?: string) {
    pick(id);
    setExtra(undefined);
    fit(0);
  }
  function inspect(next: MapSelection) {
    if (next.kind === 'order') choose(next.id);
    else setExtra(next);
    setOpen(true);
  }
  function switchSource(next: 'live' | 'battle') {
    setChoice(next);
    setFilter(undefined);
    setPolicy(undefined);
    choose(undefined);
    setOpen(false);
  }
  function switchPolicy(next: Run['mode']) {
    setPolicy(next);
    if (!live) {
      const other = next === 'baseline' ? before : after;
      const same = other?.source?.data.orders.some((o) => o.id === order?.id);
      choose(same || !other?.source ? order?.id : undefined);
      setFilter(undefined);
    }
  }
  async function optimize(orders: Order[]) {
    if (pending || !live || !orders.length) return;
    setPending(true);
    setPlan(undefined);
    setMessage('Requesting dispatch…');
    setOpen(true);
    try {
      const next = await dispatch(mode, orders);
      setPlan(next);
      setFilter(undefined);
      choose(next.assignments[0]?.order_ids[0] ?? next.unassigned_order_ids[0]);
      setMessage(
        next.assignments.length +
          ' routes · ' +
          next.unassigned_order_ids.length +
          ' unassigned orders',
      );
    } catch {
      setMessage(
        'Could not confirm the plan. Check the queue before retrying.',
      );
    } finally {
      setPending(false);
      invalidate('orders', 'stores', 'riders', 'map', 'summary');
    }
  }
  const label = mode === 'optimized' ? 'HyperSpeed' : 'Baseline';
  const sources = [
    ...new Set(
      [focus?.pickup?.source, focus?.delivery?.source].filter(Boolean),
    ),
  ];
  const failed = snapshot?.error || (!live && restoreError);
  return (
    <section className="ops-tower">
      <header>
        <div>
          <small>
            Bengaluru · {live ? 'Citywide dispatch' : 'Simulation playback'}
          </small>
          <h1>Operations Control Tower</h1>
        </div>
        <Link to={live ? '/order-demo' : '/arena'}>
          {live ? 'Place a test order →' : 'Battle Arena →'}
        </Link>
      </header>
      <div className="ops-layout" data-open={open}>
        <aside className="ops-queue">
          <div className="ops-modes" role="group" aria-label="Data source">
            <button
              disabled={pending || (!pair && !runId)}
              aria-pressed={!live}
              onClick={() => switchSource('battle')}
            >
              Active Battle Run
            </button>
            <button
              disabled={pending}
              aria-pressed={live}
              onClick={() => switchSource('live')}
            >
              Live Dispatch Queue
            </button>
          </div>
          <div className="ops-status" role="status">
            {live
              ? 'Live Queue'
              : battle
                ? 'Inspecting Active Battle'
                : 'Battle playback'}{' '}
            ·{' '}
            {data
              ? rows.length + ' Orders'
              : run?.status === 'queued'
                ? 'Queued'
                : failed
                  ? 'Unavailable'
                  : 'Loading…'}
            {!live && run && ' · ' + label + ' · ' + run.status}
          </div>
          <div className="ops-modes" role="group" aria-label="Dispatch policy">
            {(['optimized', 'baseline'] as const).map((m) => (
              <button
                key={m}
                aria-pressed={mode === m}
                disabled={
                  pending ||
                  (!live &&
                    !(m === 'baseline'
                      ? pair?.baselineRun
                      : pair?.optimizedRun))
                }
                onClick={() => switchPolicy(m)}
              >
                {m === 'optimized' ? 'HyperSpeed Optimized' : 'Baseline'}
              </button>
            ))}
          </div>
          {live ? (
            <>
              <button
                className="ops-dispatch"
                disabled={pending || !eligible.length || failed}
                onClick={() => void optimize(eligible)}
              >
                Run Dispatch Optimize
              </button>
              <small role="status">
                {message ||
                  (data ? eligible.length + ' orders awaiting dispatch' : '')}
                {restoreError && ' · Battle history unavailable'}
              </small>
            </>
          ) : (
            <small>
              Read-only playback
              {run?.scenario && ' · Seed #' + run.scenario.random_seed}
            </small>
          )}
          {failed && (
            <p role="alert">
              {live
                ? 'Queue unavailable or stale. Reconnecting…'
                : 'Battle snapshot unavailable or stale. Check the saved route.'}
            </p>
          )}
          <div className="ops-stats">
            {[
              ['Assigned', groups.Assigned.length],
              ['Unassigned', groups.Unassigned.length],
              ['Batched / Multi-stop', batched],
            ].map(([title, n]) => (
              <div key={title}>
                <strong>{data ? n : '—'}</strong>
                {title}
              </div>
            ))}
          </div>
          <div
            className="ops-modes ops-filters"
            role="group"
            aria-label="Assignment filter"
          >
            {(['Assigned', 'Unassigned', 'All'] as const).map((f) => (
              <button
                key={f}
                aria-pressed={active === f}
                onClick={() => {
                  setFilter(f);
                  choose(undefined);
                }}
              >
                {f} ({data ? groups[f].length : '—'})
              </button>
            ))}
          </div>
          <div className="ops-list" key={active + mode}>
            {visible.map((r) => (
              <button
                key={r.order.id}
                data-assigned={r.hasRider}
                aria-pressed={r.order.id === order?.id}
                onClick={() => inspect({ kind: 'order', id: r.order.id })}
              >
                <b>{formatOrderLabel(r.order.id, r.index)}</b>
                <span data-tone={r.hasRider ? 'safe' : 'late'}>
                  {r.hasRider
                    ? r.order.status === 'delivered'
                      ? 'Delivered'
                      : 'Assigned'
                    : 'Unassigned'}
                </span>
                <strong>
                  {r.order.items
                    .map((item) => formatSkuName(item.sku_id))
                    .join(', ')}
                </strong>
                <small>
                  {r.hasRider
                    ? [
                        r.storeName,
                        r.riderName,
                        r.time,
                        r.batched ? 'Batched' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : r.explanation}
                </small>
              </button>
            ))}
            {!visible.length && !failed && (
              <p>
                {data
                  ? 'No matching orders.'
                  : run?.status === 'queued'
                    ? 'Waiting for this policy to start.'
                    : 'Loading queue…'}
              </p>
            )}
          </div>
          <button onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Hide dispatch details' : 'Dispatch details & saved route'}
          </button>
        </aside>
        <div className="ops-map">
          <div className="ops-layers">
            <button
              onClick={() => {
                setShown({ ...shown, Stores: true });
                fit((n) => n + 1);
              }}
            >
              Recenter on Stores
            </button>
            {layers.map((l) => (
              <button
                key={l}
                aria-pressed={shown[l]}
                onClick={() => setShown({ ...shown, [l]: !shown[l] })}
              >
                {l}
                {l === 'All Riders' && (shown[l] ? ' (On)' : ' (Off)')}
              </button>
            ))}
          </div>
          <MapCanvas
            data={mapData}
            focus={undefined}
            grid={shown['Geo-Grid']}
            roadPlayback={false}
            trafficFlow={shown.Traffic}
            trafficIncidents={shown.Traffic}
            onSelect={inspect}
            onViewport={ignore}
            onStatus={ignore}
            overlay={(map) =>
              data &&
              mapData && (
                <>
                  <FocusOverlay
                    map={map}
                    focus={focus}
                    data={{
                      ...mapData,
                      stores: stores ?? [],
                      orders: order ? [order] : [],
                    }}
                    overview={overview}
                    select={inspect}
                    baseline={mode === 'baseline'}
                    routes={shown.Routes}
                    grid={shown['Geo-Grid']}
                  />
                  {card && (
                    <div className="ops-note" data-alert={!card.hasRider}>
                      {formatOrderLabel(card.order.id, card.index)} ·{' '}
                      {card.explanation ||
                        (!focus
                          ? 'Loading roads…'
                          : !shown.Routes
                            ? 'Routes hidden'
                            : sources.length
                              ? 'Simulated replay · ' +
                                sources.join(' + ') +
                                ' · ' +
                                focus.origin
                              : 'Store location unavailable')}
                      {focus?.diagnostic &&
                        focus.store &&
                        ' · Nearest store shown for reference'}
                    </div>
                  )}
                </>
              )
            }
          />
          <small>
            © <a href="https://www.tomtom.com/legal/copyright/">TomTom</a> · ©{' '}
            <a href="https://www.openstreetmap.org/copyright">
              OpenStreetMap contributors
            </a>
          </small>
        </div>
        {open && (
          <ExplainabilityDrawer
            key={inspected ?? 'live'}
            data={data}
            selection={selection}
            order={extra ? undefined : order}
            plan={live ? plan : undefined}
            runId={inspected}
            close={() => setOpen(false)}
          />
        )}
      </div>
      <footer>
        <Link to="/overview">Legacy Full Overview</Link>
      </footer>
    </section>
  );
}
