import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { Overlay, timestamp } from '../../app/ui';
import type { components } from '../../types/api';

type Alert = components['schemas']['SimulationDispatchAlert'];

const reasonLabels: Record<Alert['reason'], string> = {
  insufficient_stock: 'Insufficient stock',
  store_capacity: 'Store order capacity reached',
  rider_capacity: 'Rider capacity',
  store_unavailable: 'Store unavailable for this delivery',
};

export function DispatchAlerts({ title, alerts }: { title: string; alerts?: Alert[] }) {
  const seen = useRef(new Set<string>());
  const [queue, setQueue] = useState<Alert[]>([]);
  const [selected, setSelected] = useState<Alert | null>(null);
  const toast = queue[0];
  useEffect(() => {
    if (!alerts?.length) return;
    const isFirstLoad = seen.current.size === 0;
    const incoming = alerts.filter((alert) => !seen.current.has(alert.id));
    if (!incoming.length) return;
    incoming.forEach((alert) => seen.current.add(alert.id));
    const stockouts = incoming.filter((alert) => alert.kind === 'stock_out');
    const otherAlerts = incoming.filter((alert) => alert.kind !== 'stock_out');
    setQueue((current) => isFirstLoad
      ? [...current, ...(stockouts.length ? stockouts.slice(-1) : incoming.slice(-1))]
      : [...stockouts, ...current, ...otherAlerts]);
  }, [alerts]);
  const dismiss = () => setQueue((current) => current.slice(1));
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setQueue((current) => current.slice(1)), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  if (!alerts?.length && !selected) return null;
  return (
    <>
      {toast && (
        <div className="simulation-alert-toast" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <button type="button" className="simulation-alert-message" onClick={() => {
            setSelected(toast);
            dismiss();
          }}>
            {toast.message}
          </button>
          <button type="button" aria-label="Dismiss alert" onClick={dismiss}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      <section className="panel" aria-label={title}>
        <div className="panel-header"><h2>{title}</h2></div>
        <ul className="reason-list phase-content">
          {[...(alerts ?? [])].reverse().map((alert) => (
            <li key={alert.id}>
              <button type="button" className="simulation-alert-row" onClick={() => setSelected(alert)}>
                <span>{alert.message}</span>
                <time className="muted" dateTime={alert.occurred_at}>{timestamp(alert.occurred_at)}</time>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <Overlay
        open={Boolean(selected)}
        close={() => setSelected(null)}
        title={selected?.kind === 'stock_out'
          ? 'Product out of stock'
          : selected?.kind === 'rider_overload' ? 'Rider overload' : 'Order reassignment'}
      >
        {selected && (
          <div className="phase-content stack">
            <p>{selected.message}</p>
            <dl className="simulation-alert-details">
              {selected.order_code && <><dt>Order</dt><dd>{selected.order_code}</dd></>}
              {selected.store_name && (
                <><dt>{selected.kind === 'order_reassigned' ? 'Original dark store' : 'Affected dark store'}</dt>
                  <dd>{selected.store_name}</dd></>
              )}
              {selected.assigned_store_name && <><dt>Assigned dark store</dt><dd>{selected.assigned_store_name}</dd></>}
              {selected.kind === 'stock_out' && <>
                <dt>Product</dt><dd>{selected.product_name}</dd>
                <dt>SKU</dt><dd>{selected.sku_id}</dd>
                <dt>Available at time of alert</dt><dd>0 units</dd>
              </>}
              <dt>Reason</dt><dd>{reasonLabels[selected.reason]}</dd>
              <dt>Time (IST)</dt><dd>{timestamp(selected.occurred_at)}</dd>
            </dl>
            {!!selected.stock_shortfalls?.length && (
              <ul className="reason-list">
                {selected.stock_shortfalls.map((item) => (
                  <li key={item.sku_id}>
                    <strong>{item.product_name}</strong>
                    <p>
                      {item.is_carried
                        ? (item.available_quantity === 0 ? 'Out of stock. ' : '')
                        : 'This store does not carry this product. '}
                      Requested {item.requested_quantity}, available {item.available_quantity}.
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {!!selected.riders_at_capacity?.length && (
              <p><strong>Riders at capacity</strong> {selected.riders_at_capacity.join(', ')}</p>
            )}
          </div>
        )}
      </Overlay>
    </>
  );
}
