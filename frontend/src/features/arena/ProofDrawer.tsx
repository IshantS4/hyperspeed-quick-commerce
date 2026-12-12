import { useState } from 'react';
import type { Run } from '../../api/pairedArenaApi';
import { useArena } from '../../state/ArenaContext';
import {
  formatEngineLabel,
  formatDecision,
  formatOrderLabel,
  formatRiderLabel,
  formatSimulationStore,
} from '../../utils/displayLabels';
import { ComparisonResults } from '../analytics/Comparison';
import { Drawer, minutes } from './Scoreboard';

export const disruptions = [
  ['include_rain_disruption', 'rain', 'Rain'],
  ['include_store_stock_out', 'store_stock_out', 'Store Stock-Out'],
  ['include_demand_surge', 'demand_surge', 'Demand Surge'],
  ['include_rider_shortage', 'rider_shortage', 'Rider Shortage'],
] as const;

function storeLabel(run: Run, id: string) {
  const index = run.scenario?.stores.findIndex((s) => s.store_id === id) ?? -1;
  return formatSimulationStore(id, index);
}
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Asia/Kolkata',
  });

export function Sample({ run }: { run?: Run }) {
  const sample = run?.dispatch_sample;
  if (!run || !sample) return <p>No route sample available yet.</p>;
  const { route, eta_predictions, decision_reasons } = sample;
  const label = (id: string) =>
    formatOrderLabel(
      id,
      route.order_ids.indexOf(id) >= 0
        ? route.order_ids.indexOf(id)
        : undefined,
    );
  return (
    <div>
      <strong>
        {route.order_ids.length > 1
          ? 'Batch of ' + route.order_ids.length
          : 'Solo trip'}{' '}
        · {storeLabel(run, route.store_id)} · {formatRiderLabel(route.rider_id)}
      </strong>
      <details>
        <summary>Stops, reasons and estimates</summary>
        {route.stops.map((stop) => (
          <p key={stop.sequence}>
            {stop.sequence}.{' '}
            {stop.stop_type === 'pickup' ? 'Pickup' : 'Delivery'} ·{' '}
            {label(stop.order_id)} · {time(stop.estimated_arrival_at)} IST
          </p>
        ))}
        {eta_predictions.map((eta) => (
          <p key={eta.order_id}>
            {label(eta.order_id)} · {minutes(eta.eta_seconds / 60)} ·{' '}
            {time(eta.predicted_eta_at)} IST
          </p>
        ))}
        {decision_reasons
          .filter((reason) => reason.code !== 'ROUTING_MODE')
          .map((reason, index) => (
            <p key={index}>{formatDecision(reason)}</p>
          ))}
      </details>
    </div>
  );
}

export function Log({ run, full = false }: { run?: Run; full?: boolean }) {
  if (!run?.disruptions?.length) return <p>No disruptions reported.</p>;
  const events = full ? run.disruptions : run.disruptions.slice(-1);
  return (
    <div className="arena-log">
      {events.map((event) => {
        const stores =
          run.scenario?.stores.filter((store) =>
            event.affected_entity_ids?.includes(store.store_id),
          ) ?? [];
        return (
          <article key={event.id}>
            <strong>
              {
                disruptions.find(
                  ([, type]) => type === event.disruption_type,
                )?.[2]
              }{' '}
              · {event.trigger} ·{' '}
              {event.starts_at_seconds.toLocaleString('en-IN')} s
            </strong>
            {stores.map((s) => (
              <p key={s.store_id}>{storeLabel(run, s.store_id)}</p>
            ))}
            <p>{event.action_taken}</p>
            {(full ? event.adaptations : event.adaptations.slice(-1)).map(
              (adaptation, index) => (
                <div key={index}>
                  <p>
                    {adaptation.action_taken} ·{' '}
                    {adaptation.affected_order_count} orders affected
                  </p>
                  {full && (
                    <details>
                      <summary>Affected routes and orders</summary>
                      <p>
                        Routes ·{' '}
                        {adaptation.affected_route_plan_ids
                          ?.map((id) => 'Route #' + id.slice(-4).toUpperCase())
                          .join(', ') || '—'}
                      </p>
                      <p>
                        Orders ·{' '}
                        {adaptation.affected_order_ids
                          ?.map((id) => formatOrderLabel(id))
                          .join(', ') || '—'}
                      </p>
                    </details>
                  )}
                </div>
              ),
            )}
          </article>
        );
      })}
    </div>
  );
}

function Config({ run }: { run: Run }) {
  const [message, setMessage] = useState('');
  const json = JSON.stringify(run.scenario, null, 2);
  if (!run.scenario) return <p>Saved configuration unavailable.</p>;
  return (
    <div>
      <p>
        {formatEngineLabel(run.algorithm_version)} · Seed #
        {run.scenario.random_seed}
      </p>
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(json);
            setMessage('Copied');
          } catch {
            setMessage('Open the configuration to copy manually.');
          }
        }}
      >
        Copy Replay Config
      </button>{' '}
      <span role="status">{message}</span>
      <details>
        <summary>Frozen configuration · Technical details</summary>
        <pre>{json}</pre>
      </details>
    </div>
  );
}
export function ProofDrawer() {
  const { baselineRun, optimizedRun, comparisonResult, simError } = useArena();
  const [tab, setTab] = useState(0);
  return (
    <Drawer
      labels={[
        'Store & Disruption Alerts',
        'KPI Charts',
        'Delivery Estimate Accuracy',
        'Reproducibility Config',
      ]}
      selected={tab}
      select={setTab}
    >
      {tab === 1 ? (
        comparisonResult ? (
          <ComparisonResults data={comparisonResult} loading={false} />
        ) : (
          <p>
            {simError
              ? 'Comparison unavailable. Check the run details above.'
              : 'Charts require two compatible completed runs.'}
          </p>
        )
      ) : (
        <div className="arena-split">
          {(['baseline', 'optimized'] as const).map((mode) => {
            const run = mode === 'baseline' ? baselineRun : optimizedRun;
            const error = (comparisonResult?.[mode] ?? run?.kpi_summary)
              ?.eta_mae_minutes;
            const complete = run?.status === 'completed';
            return (
              <div key={mode}>
                <h3>{mode === 'baseline' ? 'Baseline' : 'HyperSpeed'}</h3>
                {tab === 0 ? (
                  <Log run={run} full />
                ) : tab === 2 ? (
                  <>
                    <strong>{minutes(error)} · Average absolute error</strong>
                    <p
                      data-tone={
                        complete && error != null
                          ? error < 2
                            ? 'positive'
                            : 'negative'
                          : undefined
                      }
                    >
                      {!complete || error == null
                        ? 'Target under 2 min · Awaiting final data'
                        : error < 2
                          ? 'Passed · Under 2 min'
                          : 'Target missed · 2 min or more'}
                    </p>
                    <p>
                      First estimate vs. actual delivery for completed orders
                      with forecasts.
                    </p>
                  </>
                ) : run ? (
                  <Config key={run.id} run={run} />
                ) : (
                  <p>Start a run or load saved results.</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Drawer>
  );
}
