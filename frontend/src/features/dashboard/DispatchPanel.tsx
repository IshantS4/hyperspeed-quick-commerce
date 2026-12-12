import {
  formatOrderLabel,
  formatRiderLabel,
  formatStoreName,
  formatEtaDisplay,
} from '../../utils/displayLabels';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { invalidate } from '../../api/operationsFeed';
import type { components } from '../../types/api';
import { timestamp } from '../../app/ui';

export function DispatchPanel() {
  const [plan, setPlan] = useState<components['schemas']['DispatchPlan']>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  async function optimize() {
    setPending(true);
    setError(false);
    setPlan(undefined);
    try {
      const { data } = await apiClient.POST('/api/v1/dispatch/optimize', {
        body: { mode: 'optimized', order_ids: [] },
      });
      if (!data) throw new Error();
      setPlan(data);
      invalidate('orders', 'riders', 'stores', 'summary', 'map');
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="dispatch-panel">
      <button type="button" disabled={pending} onClick={optimize}>
        {pending ? 'Dispatching…' : 'Run Dispatch Optimize'}
      </button>
      <Link to="/arena">Inspect saved runs</Link>
      {error && (
        <p role="alert">
          Dispatch unavailable. Check API connectivity and order eligibility.
        </p>
      )}
      {plan && (
        <div aria-live="polite">
          <h2>Dispatch results · {timestamp(plan.created_at)}</h2>
          {!plan.assignments.length && (
            <p>
              No assignments. Select a saved run in Battle Arena to inspect a
              previous route.
            </p>
          )}
          {plan.assignments.map((a) => (
            <details key={a.route_plan_id}>
              <summary title={a.order_ids.join(', ')}>
                {a.batch_id ? 'Batch' : 'Assignment'} ·{' '}
                {a.order_ids.map((id) => formatOrderLabel(id)).join(', ')} ·{' '}
                {formatEtaDisplay(a.predicted_eta_at)}
              </summary>
              <p>
                <span title={a.store_id}>{formatStoreName(a.store_id)}</span> ·{' '}
                <span title={a.rider_id}>{formatRiderLabel(a.rider_id)}</span>
              </p>
              {a.decision_reasons.map((reason, i) => (
                <p key={i}>
                  <span title={reason.code}>{reason.message}</span>
                </p>
              ))}
              <Link to={`/ops?order_id=${a.order_ids[0]}`}>Inspect route</Link>
            </details>
          ))}
          {plan.unassigned_orders.map((order) => (
            <details key={order.order_id}>
              <summary title={order.order_id}>
                Unassigned · {formatOrderLabel(order.order_id)}
              </summary>
              {order.decision_reasons.map((reason, i) => (
                <p key={i}>
                  <span title={reason.code}>{reason.message}</span>
                </p>
              ))}
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
