import { useState, useEffect } from 'react';
import { orderSnapshot, type Run } from '../../api/pairedArenaApi';
import {
  formatOrderLabel,
  formatZoneLabel,
  formatSkuName,
} from '../../utils/displayLabels';
import { totalGenerated } from '../analytics/GeneratedTotal';
import { minutes } from './Scoreboard';
import { Sample, Log } from './ProofDrawer';
import {
  pairOrders,
  compareRows,
  type Row,
  type Side,
} from './orderComparison';
import { OrderRouteCompareModal } from './OrderRouteCompareModal';
export { pairOrders } from './orderComparison';

function Outcome({ side }: { side?: Side }) {
  if (!side) return <span>Missing from this run</span>;
  return (
    <div>
      <strong>
        {side.delivered
          ? 'Delivered' + (side.time == null ? '' : ' · ' + minutes(side.time))
          : 'Undelivered'}
      </strong>
      {side.reason && (
        <div>
          <span className="fair-failure">{side.reason}</span>
        </div>
      )}
      <p>
        {[
          side.order.assigned_store_id && side.storeName,
          side.order.assigned_rider_id && side.riderName,
          side.batched && 'Batched',
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </div>
  );
}

export function StoreTransferAlertsTab({
  baseline,
  optimized,
  stress = false,
}: {
  baseline?: Run;
  optimized?: Run;
  stress?: boolean;
}) {
  const [tab, setTab] = useState(0);
  const [rows, setRows] = useState<Row[]>();
  const [selected, select] = useState<Row>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (baseline?.status !== 'completed' || optimized?.status !== 'completed')
      return;
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(60000),
    ]);
    async function read(run: Run) {
      const snapshot = await orderSnapshot(run.id, signal);
      const ids = new Set(snapshot.orders.map((o) => o.id));
      if (
        ids.size !== snapshot.orders.length ||
        (run.kpi_summary && ids.size !== totalGenerated(run.kpi_summary))
      )
        throw new Error('Incomplete snapshot');
      return snapshot;
    }
    Promise.all([read(baseline), read(optimized)])
      .then(([a, b]) => {
        if (!controller.signal.aborted)
          setRows(
            pairOrders(
              a.orders,
              b.orders,
              baseline,
              optimized,
              a.cutoff,
              b.cutoff,
            ).sort(compareRows),
          );
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [baseline, optimized, retry]);
  const groups = [
    rows?.filter((r) => r.win),
    rows,
    rows?.filter((r) => r.bothFailed),
  ];
  const visible = groups[tab];
  const count = (run?: Run) =>
    run?.kpi_summary ? totalGenerated(run.kpi_summary) : undefined;
  const separate = rows?.some((r) => !r.a || !r.b);
  return (
    <section className="arena-surface">
      <div className="arena-line">
        <h2>Order-by-Order Full Table</h2>
        {rows && (
          <span className="arena-delta" aria-live="polite">
            {separate
              ? 'Showing ' +
                visible?.length +
                ' rows · Baseline ' +
                (count(baseline) ?? '—') +
                ' / HyperSpeed ' +
                (count(optimized) ?? '—') +
                ' generated'
              : 'Showing ' +
                visible?.length +
                ' of ' +
                (count(baseline) ?? count(optimized) ?? rows.length) +
                ' generated orders'}
          </span>
        )}
      </div>
      <div
        className="arena-tabs fair-tabs"
        role="group"
        aria-label="Order comparison"
      >
        {[
          'HyperSpeed Wins / Rescued',
          'Compare All Orders',
          'Both Undelivered',
        ].map((label, i) => (
          <button
            key={label}
            aria-pressed={tab === i}
            onClick={() => setTab(i)}
          >
            {label} ({groups[i]?.length ?? '—'})
          </button>
        ))}
      </div>
      {error ? (
        <p role="alert">
          Order snapshots are incomplete or unavailable.{' '}
          <button
            onClick={() => {
              setError(false);
              setRetry((v) => v + 1);
            }}
          >
            Retry
          </button>
        </p>
      ) : !visible ? (
        <p>
          {baseline?.status === 'completed' && optimized?.status === 'completed'
            ? 'Loading simulated outcomes…'
            : 'Order outcomes appear after both simulations complete.'}
        </p>
      ) : (
        <>
          {tab === 0 && (
            <p>
              Rescues, faster deliveries and delivered orders with a store
              change or new batch. Store changes and batching alone do not
              establish a time saving.
            </p>
          )}
          {!visible.length ? (
            <p>No matching orders.</p>
          ) : (
            <div className="fair-results" key={tab}>
              <div className="fair-row">
                <b>Order</b>
                <b>Baseline</b>
                <b>HyperSpeed</b>
              </div>
              {visible.map((row) => {
                const source = (row.a ?? row.b)!.order;
                return (
                  <div className="fair-row" data-win={row.win} key={row.id}>
                    <div>
                      <strong>{formatOrderLabel(row.id, row.index)}</strong> ·{' '}
                      {formatZoneLabel(source.delivery_address_label)}
                      <p>
                        {source.items
                          .map((item) => formatSkuName(item.sku_id))
                          .join(', ')}
                      </p>
                      {row.alerts.map((alert) => (
                        <b className="arena-chip" key={alert}>
                          {alert}
                        </b>
                      ))}
                      <button
                        className="route-link"
                        onClick={() => select(row)}
                        aria-label={
                          'View road route map for ' +
                          formatOrderLabel(row.id, row.index)
                        }
                      >
                        Click to view road route map →
                      </button>
                    </div>
                    <Outcome side={row.a} />
                    <Outcome side={row.b} />
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
      {!stress && (
        <details>
          <summary>
            Store Transfer &amp; Replan Alerts · Routes &amp; Replans
          </summary>
          <div className="arena-split">
            {[baseline, optimized].map((run, i) => (
              <div key={i}>
                <h3>{i ? 'HyperSpeed' : 'Baseline'}</h3>
                <Sample run={run} />
                <Log run={run} full />
              </div>
            ))}
          </div>
        </details>
      )}
      {selected && baseline && optimized && (
        <OrderRouteCompareModal
          row={selected}
          baseline={baseline}
          optimized={optimized}
          close={() => select(undefined)}
        />
      )}
    </section>
  );
}
