import {
  formatOrderLabel,
  formatRiderLabel,
  formatStoreName,
} from '../../utils/displayLabels';
import { DataState, Status, timestamp } from '../../app/ui';
import type { components } from '../../types/api';

type Plan = components['schemas']['DispatchPlan'];
const seconds = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });

function Reasons({
  reasons,
}: {
  reasons: components['schemas']['DecisionReason'][];
}) {
  return (
    <ul className="dispatch-reasons">
      {reasons.map(({ code, message, value }, index) => (
        <li key={`${code}-${index}`}>
          {message}
          {value != null && (
            <>
              {' '}
              <span className="mono">
                {seconds.format(value)}
                {code === 'BATCH_SAVINGS' && ' s'}
              </span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

export function DispatchResults({
  plan,
  pending,
  error,
}: {
  plan?: Plan;
  pending: boolean;
  error: string;
}) {
  const rows = plan?.assignments ?? [];
  const unassigned = plan?.unassigned_orders ?? [];
  return (
    <section className="panel" aria-label="Dispatch results">
      <div className="panel-header">
        <h2>Dispatch results</h2>
        {plan && (
          <div className="chart-meta">
            <Status value={plan.is_simulated ? 'simulation' : 'live'} />
            <time className="mono" dateTime={plan.created_at}>
              {timestamp(plan.created_at)}
            </time>
          </div>
        )}
      </div>
      {pending && (
        <DataState
          kind="loading"
          title="Optimizing dispatch"
          description="The service is evaluating eligible orders and assignments."
        />
      )}
      {error && (
        <DataState
          kind="error"
          title="Dispatch optimization could not complete"
          description={error}
        />
      )}
      {!pending && !error && !plan && (
        <DataState
          kind="empty"
          title="No dispatch plan yet"
          description="Run optimization to inspect current assignments and decision reasons."
        />
      )}
      {plan && rows.length === 0 && unassigned.length === 0 && (
        <DataState
          kind="empty"
          title="No eligible orders"
          description="The latest dispatch plan contains no assigned or unassigned orders."
        />
      )}
      {!!(rows.length || unassigned.length) && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Orders</th>
                <th>Assignment</th>
                <th>Decision reasons</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.route_plan_id}>
                  <td className="mono">
                    {row.order_ids.map((id) => (
                      <div key={id} title={id}>
                        {formatOrderLabel(id)}
                      </div>
                    ))}
                  </td>
                  <td>
                    <details>
                      <summary>
                        {row.batch_id ? 'Batch' : 'Single order'}
                      </summary>
                      <div>
                        <span title={row.store_id}>
                          {formatStoreName(row.store_id)}
                        </span>
                      </div>
                      <div>
                        <span title={row.rider_id}>
                          {formatRiderLabel(row.rider_id)}
                        </span>
                      </div>
                    </details>
                  </td>
                  <td>
                    <Reasons reasons={row.decision_reasons} />
                  </td>
                </tr>
              ))}
              {unassigned.map((row) => (
                <tr key={row.order_id}>
                  <td title={row.order_id}>{formatOrderLabel(row.order_id)}</td>
                  <td>Unassigned</td>
                  <td>
                    <Reasons reasons={row.decision_reasons} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
