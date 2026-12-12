import { useCallback, useEffect, useId, useRef } from 'react';
import type { PointerEvent } from 'react';
import { X } from 'lucide-react';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import { Status, timestamp } from '../../app/ui';
import type { components } from '../../types/api';
import { markerIcons } from '../live-map/markerIcons';
import './order-card.css';

type Order = components['schemas']['Order'];

const stages = ['Processing', 'Assigned', 'Out for delivery', 'Delivered'];
const currentStage: Record<Exclude<Order['status'], 'cancelled'>, number> = {
  placed: 0,
  accepted: 0,
  picking: 0,
  ready_for_dispatch: 0,
  assigned: 1,
  picked_up: 1,
  out_for_delivery: 2,
  delivered: 3,
};

function tilt(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType === 'touch') return;
  const surface = event.currentTarget;
  const bounds = surface.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width - 0.5;
  const y = (event.clientY - bounds.top) / bounds.height - 0.5;
  surface.style.setProperty('--card-rotate-x', `${-y * 12}deg`);
  surface.style.setProperty('--card-rotate-y', `${x * 12}deg`);
  surface.style.setProperty('--card-icon-x', `${x * 20}px`);
  surface.style.setProperty('--card-icon-y', `${y * 20 - 14}px`);
}

function resetTilt(event: PointerEvent<HTMLDivElement>) {
  const { style } = event.currentTarget;
  for (const property of ['--card-rotate-x', '--card-rotate-y', '--card-icon-x', '--card-icon-y']) {
    style.removeProperty(property);
  }
}

export function OrderCard({
  order,
  runId,
  skuNames,
  riderName,
  onClose,
}: {
  order: Order;
  runId?: string;
  skuNames?: Record<string, string>;
  riderName?: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const storeId = order.assigned_store_id;
  const riderId = order.assigned_rider_id;
  const stage = order.status === 'cancelled' ? -1 : currentStage[order.status];
  const loadAssignments = useCallback(async (signal: AbortSignal) => {
    if (!storeId && (!riderId || riderName)) return undefined;
    if (runId) {
      const { data } = await apiClient.GET('/api/v1/simulations/{run_id}/operations', {
        params: { path: { run_id: runId } },
        signal,
      });
      return {
        store: data?.stores.find((store) => store.id === storeId)?.name,
        rider: data?.riders.find((rider) => rider.id === riderId)?.name,
      };
    }
    const [store, rider] = await Promise.allSettled([
      storeId ? apiClient.GET('/api/v1/stores/{store_id}', { params: { path: { store_id: storeId } }, signal }) : undefined,
      riderId && !riderName
        ? apiClient.GET('/api/v1/riders/{rider_id}', { params: { path: { rider_id: riderId } }, signal })
        : undefined,
    ]);
    return {
      store: store.status === 'fulfilled' ? store.value?.data?.name : undefined,
      rider: rider.status === 'fulfilled' ? rider.value?.data?.name : undefined,
    };
  }, [riderId, riderName, runId, storeId]);
  const assignments = useSnapshot(runId ? 'simulation' : 'orders', loadAssignments);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function close() {
    dialog.current?.close();
    onClose();
  }

  return (
    <dialog
      ref={dialog}
      className="overlay order-card-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.currentTarget === event.target) close(); }}
    >
      <div className="order-card-surface" onPointerMove={tilt} onPointerLeave={resetTilt} onPointerCancel={resetTilt}>
        <article className="order-card">
          <button type="button" className="icon-button order-card-close" aria-label="Close order details" onClick={close}>
            <X size={18} aria-hidden="true" />
          </button>
          <img className="order-card-rider" src={markerIcons.rider} alt="" />
          <h2 id={titleId}>{order.order_code}</h2>
          <ul className="order-card-products" aria-label="Products">
            {order.items.map((item) => (
              <li key={item.sku_id}>
                <span title={item.sku_id}>{skuNames?.[item.sku_id] ?? item.sku_id}</span>
                <span> × {item.quantity}</span>
              </li>
            ))}
          </ul>
          <Status value={order.status} />
          {order.delivered_at ? (
            <p className="order-card-eta">Delivered <time dateTime={order.delivered_at}>{timestamp(order.delivered_at)}</time></p>
          ) : order.predicted_eta_at && stage !== -1 && (
            <p className="order-card-eta">ETA <time dateTime={order.predicted_eta_at}>{timestamp(order.predicted_eta_at)}</time></p>
          )}
          <dl className="order-card-assignments">
            <div>
              <dt>Driver</dt>
              <dd>{riderName ?? assignments?.data?.rider ?? (riderId ? riderId.slice(0, 8) : 'Awaiting assignment')}</dd>
            </div>
            <div>
              <dt>Dark store</dt>
              <dd>{assignments?.data?.store ?? (storeId ? storeId.slice(0, 8) : 'Awaiting assignment')}</dd>
            </div>
          </dl>
          {stage !== -1 && (
            <ol className="order-card-progress" aria-label="Delivery progress">
              {stages.map((name, index) => (
                <li key={name} data-reached={index <= stage} aria-current={index === stage ? 'step' : undefined}>
                  {name}
                </li>
              ))}
            </ol>
          )}
        </article>
      </div>
    </dialog>
  );
}
