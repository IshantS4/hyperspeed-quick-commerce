import type { InstantOutcome } from '../../api/pairedArenaApi';
import {
  formatRiderLabel,
  formatEtaDisplay,
  formatDecision,
  formatOrderLabel,
} from '../../utils/displayLabels';

export function PairedOrderCompareCard({
  baseline,
  optimized,
}: {
  baseline: InstantOutcome;
  optimized: InstantOutcome;
}) {
  const transfer =
    baseline.assignedStore &&
    optimized.assignedStore &&
    baseline.assignedStore.id !== optimized.assignedStore.id;
  return (
    <section className="lab-verdict">
      <h2>Paired Identical Test Orders</h2>
      {transfer && <strong>Store Transferred</strong>}
      <div>
        {[baseline, optimized].map((result, i) => (
          <article key={result.orderId}>
            <h3>{i ? 'HyperSpeed' : 'Normal App'}</h3>
            <small>{formatOrderLabel(result.orderId)}</small>
            <p>{result.assignedStore?.name ?? 'Store unassigned'}</p>
            <p>
              {result.riderId
                ? formatRiderLabel(result.riderId)
                : 'Rider unassigned'}
            </p>
            <b>
              {result.status === 'unassigned'
                ? 'Awaiting Dispatch'
                : result.etaMinutes == null
                  ? 'Estimate unavailable'
                  : formatEtaDisplay(String(result.etaMinutes) + ' min')}
            </b>
            {[...result.decision_reasons, ...result.rejection_reasons].map(
              (r) => (
                <p key={r.code}>{formatDecision(r)}</p>
              ),
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
