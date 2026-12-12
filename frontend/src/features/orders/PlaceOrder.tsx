import {
  formatOrderLabel,
  formatEtaDisplay,
  formatSkuName,
} from '../../utils/displayLabels';
import { useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Plus, Trash2 } from 'lucide-react';
import { apiClient, ApiRequestError } from '../../api/client';
import { invalidate } from '../../api/operationsFeed';
import { Overlay, Status, requestErrorDescription } from '../../app/ui';
import type { components } from '../../types/api';

type OrderResult = components['schemas']['OrderCreateResponse'];
type Priority = components['schemas']['OrderPriority'];

function ProductField({ id }: { id: number }) {
  const [custom, setCustom] = useState(false);
  return (
    <div>
      <label>
        Product
        <select
          name={custom ? undefined : `sku-${id}`}
          onChange={(event) => setCustom(event.target.value === 'custom')}
        >
          {['SKU-MILK-1L', 'SKU-BREAD-01'].map((code) => (
            <option key={code} value={code} title={code}>
              {formatSkuName(code)}
            </option>
          ))}
          <option value="custom">Enter product code</option>
        </select>
      </label>
      {custom && (
        <label>
          Product code
          <input name={`sku-${id}`} required />
        </label>
      )}
    </div>
  );
}

export function PlaceOrder({
  open,
  close,
}: {
  open: boolean;
  close: () => void;
}) {
  const [items, setItems] = useState([0]);
  const nextItem = useRef(1);
  const requestInFlight = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiRequestError | Error>();
  const [result, setResult] = useState<OrderResult>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestInFlight.current) return;
    const form = new FormData(event.currentTarget);
    requestInFlight.current = true;
    setSubmitting(true);
    setError(undefined);
    try {
      const { data } = await apiClient.POST('/api/v1/orders', {
        body: {
          customer_location: {
            latitude: Number(form.get('latitude')),
            longitude: Number(form.get('longitude')),
          },
          delivery_address_label: String(form.get('zone')).trim(),
          items: items.map((id) => ({
            sku_id: String(form.get(`sku-${id}`)).trim(),
            quantity: Number(form.get(`quantity-${id}`)),
          })),
          priority: form.get('priority') as Priority,
          is_simulated: true,
        },
      });
      if (!data) throw new Error('The API returned no order confirmation.');
      setResult(data);
      invalidate('orders', 'map', 'summary');
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure
          : new Error('Order could not be placed.'),
      );
    } finally {
      requestInFlight.current = false;
      setSubmitting(false);
    }
  }

  function resetAndClose() {
    if (requestInFlight.current) return;
    close();
  }

  return (
    <Overlay title="Place Test Order" open={open} close={resetAndClose}>
      {result ? (
        <div className="dialog-content">
          <p>
            Created{' '}
            <strong title={result.order.order_code}>
              {formatOrderLabel(result.order.id)}
            </strong>{' '}
            <Status value={result.is_simulated ? 'simulation' : 'live'} />
          </p>
          <p>
            Customer ETA <Status value={result.eta_status} />
          </p>
          <p className="mono">
            {formatEtaDisplay(
              result.eta?.predicted_eta_at ?? result.order.predicted_eta_at,
              result.order.status,
              undefined,
              result.order,
            )}
          </p>
          <button
            onClick={() => {
              setResult(undefined);
              setItems([0]);
            }}
          >
            Place another
          </button>
        </div>
      ) : (
        <form className="dialog-content form-stack" onSubmit={submit}>
          <label>
            Delivery zone <input name="zone" required />
          </label>
          <div className="form-row">
            <label>
              Latitude{' '}
              <input
                className="mono"
                name="latitude"
                type="number"
                min="-90"
                max="90"
                step="any"
                defaultValue="12.9716"
                required
              />
            </label>
            <label>
              Longitude{' '}
              <input
                className="mono"
                name="longitude"
                type="number"
                min="-180"
                max="180"
                step="any"
                defaultValue="77.5946"
                required
              />
            </label>
          </div>
          <label>
            Priority{' '}
            <select name="priority" defaultValue="normal">
              {(
                [
                  'low',
                  'normal',
                  'high',
                  'urgent',
                ] as const satisfies readonly Priority[]
              ).map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>Order items</legend>
            {items.map((id) => (
              <div className="form-row" key={id}>
                <ProductField id={id} />
                <label>
                  Quantity{' '}
                  <input
                    className="mono"
                    name={`quantity-${id}`}
                    type="number"
                    min="1"
                    max="2147483647"
                    step="1"
                    defaultValue="1"
                    required
                  />
                </label>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Remove item"
                  disabled={items.length === 1}
                  onClick={() =>
                    setItems((current) => current.filter((item) => item !== id))
                  }
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </fieldset>
          <button
            type="button"
            onClick={() => setItems([...items, nextItem.current++])}
          >
            <Plus size={15} /> Add item
          </button>
          {error && (
            <div className="error" role="alert">
              <p>{requestErrorDescription(error.message, 'order placement')}</p>
              {error instanceof ApiRequestError && error.apiError && (
                <details>
                  <summary>Request details</summary>
                  <small className="mono">
                    {error.apiError.code} · {error.apiError.request_id}
                  </small>
                </details>
              )}
            </div>
          )}
          <button
            className="primary flow-button"
            type="submit"
            disabled={submitting}
          >
            <span className="flow-button-label">
              {submitting ? 'Placing order…' : 'Place simulated order'}
            </span>
            <span className="flow-button-arrow" aria-hidden="true">
              <ArrowRight size={15} />
            </span>
          </button>
        </form>
      )}
    </Overlay>
  );
}
