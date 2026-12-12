import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import {
  Capacity,
  DataState,
  Pager,
  Status,
  requestErrorDescription,
  timestamp,
} from '../../app/ui';
import { useSimulationOperations } from '../simulation/useSimulationOperations';

export function Riders({ riderId, runId }: { riderId?: string; runId?: string | null }) {
  const [page, setPage] = useState(1);
  const { operations: simulation } = useSimulationOperations(runId, !riderId);
  const simulationRiders = simulation?.data?.riders;
  const isSimulation = Boolean(runId || simulationRiders);
  const load = useCallback(
    async (signal: AbortSignal) =>
      isSimulation ? undefined : (
        await apiClient.GET('/api/v1/riders', {
          signal,
          params: { query: { page, page_size: 25 } },
        })
      ).data,
    [isSimulation, page],
  );
  const loadDetail = useCallback(
    async (signal: AbortSignal) =>
      riderId && !isSimulation
        ? (
            await apiClient.GET('/api/v1/riders/{rider_id}', {
              signal,
              params: { path: { rider_id: riderId } },
            })
          ).data
        : undefined,
    [isSimulation, riderId],
  );
  const listing = useSnapshot('riders', load);
  const detail = useSnapshot('riders', loadDetail);
  const riders = listing?.data;
  const error = isSimulation ? simulation?.error : listing?.error;
  const rows = isSimulation
    ? simulationRiders?.filter((rider) => !riderId || rider.id === riderId)
    : riders?.items;

  return (
    <div className="stack">
      {riderId && !isSimulation && (
        <section className="panel" aria-label="Rider assignments">
          <div className="panel-header">
            <h2>{detail?.data?.name ?? 'Rider assignments'}</h2>
            <Link to="/riders" className="button">
              All riders
            </Link>
          </div>
          {!detail && (
            <p className="notice" role="status">
              Loading assignments…
            </p>
          )}
          {detail?.error && (
            <DataState
              kind="error"
              compact
              title="Rider assignments are unavailable"
              description={requestErrorDescription(
                detail.error,
                'rider assignments',
              )}
            />
          )}
          {detail?.data && (
            <>
              <div className="detail-summary">
                <Status value={detail.data.status} />
                <Capacity
                  name="Rider capacity"
                  tone="cyan"
                  used={detail.data.current_order_count}
                  max={detail.data.max_order_capacity}
                />
                <span>
                  Shift{' '}
                  <span className="mono">
                    {timestamp(detail.data.on_shift_since)}
                  </span>
                </span>
                <span>
                  Break due{' '}
                  <span className="mono">
                    {timestamp(detail.data.break_due_at)}
                  </span>
                </span>
              </div>
              <div className="table-scroll">
                <table aria-label="Current assignments">
                  <thead>
                    <tr>
                      <th>Orders</th>
                      <th>Store</th>
                      <th>Batch</th>
                      <th>Route</th>
                      <th>ETA (IST)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.data.assignments.map((assignment) => (
                      <tr key={assignment.route_plan_id}>
                        <td>
                          {assignment.order_ids.map((id) => (
                            <Link
                              key={id}
                              title={id}
                              className="entity-link mono assignment-order"
                              to={`/orders?order_id=${id}`}
                            >
                              {id.slice(0, 8)}
                            </Link>
                          ))}
                        </td>
                        <td>
                          <Link
                            className="entity-link mono"
                            title={assignment.store_id}
                            to={`/stores/${assignment.store_id}`}
                          >
                            {assignment.store_id.slice(0, 8)}
                          </Link>
                        </td>
                        <td
                          className="mono"
                          title={assignment.batch_id ?? undefined}
                        >
                          {assignment.batch_id?.slice(0, 8) ?? '—'}
                        </td>
                        <td>
                          <Link
                            className="entity-link mono"
                            title={assignment.route_plan_id}
                            to={`/live-map?order_id=${assignment.order_ids[0]}`}
                          >
                            {assignment.route_plan_id.slice(0, 8)}
                          </Link>
                        </td>
                        <td className="mono">
                          {timestamp(assignment.predicted_eta_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {detail.data.assignments.length === 0 && (
                <p className="notice">No active assignments.</p>
              )}
            </>
          )}
        </section>
      )}
      <section className="panel">
        {isSimulation && <div className="panel-header"><h2>Simulation riders</h2></div>}
        <div className="table-scroll">
          <table aria-label="Riders">
            <thead>
              <tr>
                <th>Rider</th>
                <th>Status</th>
                <th>Orders / capacity</th>
                <th>Shift start (IST)</th>
                <th>Break due (IST)</th>
                <th>Workload</th>
                {!isSimulation && <th>Assignments</th>}
              </tr>
            </thead>
            <tbody>
              {rows?.map((rider) => (
                <tr key={rider.id}>
                  <td>
                    <span className="mono">{rider.rider_code}</span> ·{' '}
                    {rider.name}
                  </td>
                  <td>
                    <Status value={rider.status} />
                  </td>
                  <td>
                    <Capacity
                      name={`${rider.name} capacity`}
                      tone="cyan"
                      used={rider.current_order_count}
                      max={rider.max_order_capacity}
                    />
                  </td>
                  <td className="mono">{timestamp(rider.on_shift_since)}</td>
                  <td className="mono">{timestamp(rider.break_due_at)}</td>
                  <td className="mono">
                    {Math.floor(rider.workload_seconds_today / 60)} min
                  </td>
                  {!isSimulation && <td>
                    <Link className="entity-link" to={`/riders/${rider.id}`}>
                      View assignments
                    </Link>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!(isSimulation ? simulation : listing) && (
          <p className="notice" role="status">
            Loading riders…
          </p>
        )}
        {error && (
          <DataState
            kind="error"
            compact
            title="Rider data is unavailable"
            description={requestErrorDescription(error, 'riders')}
          />
        )}
        {rows?.length === 0 && (
          <p className="notice">No riders found.</p>
        )}
        {!isSimulation && riders && (
          <Pager
            page={riders.page}
            size={riders.page_size}
            total={riders.total}
            change={setPage}
          />
        )}
      </section>
    </div>
  );
}
