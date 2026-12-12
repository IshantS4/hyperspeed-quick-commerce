import { GeneratedTotal } from '../analytics/GeneratedTotal';
import { Link } from 'react-router-dom';
import { useSnapshot } from '../../api/operationsFeed';
import { loadBenchmark } from '../analytics/runPairs';
export { loadBenchmark };

const metrics = [
  ['Avg Delivery Time', 'average_delivery_time_minutes', ' min'],
  ['On-Time SLA %', 'on_time_delivery_percent', '%'],
  ['Cost / Order ₹', 'cost_per_order_inr', '₹'],
  ['Delivery Estimate Error', 'eta_mae_minutes', ' min'],
] as const;

function format(value: number | null, unit: string) {
  if (value == null) return '—';
  const number = value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return unit === '₹' ? unit + number : number + unit;
}

export function LiveProofStrip() {
  const result = useSnapshot('simulation', loadBenchmark, 30000);
  const proof = result?.data;
  return (
    <section className="gateway-proof" aria-live="polite">
      <header>
        <h2>Full-run benchmark</h2>
        {proof && !result.error && <span>MEASURED · SEED #{proof.seed}</span>}
      </header>
      {!result ? (
        <p>Checking completed runs…</p>
      ) : result.error ? (
        <p>Benchmark unavailable. Reconnecting automatically.</p>
      ) : !proof ? (
        <div className="gateway-empty">
          <p>No matching completed runs yet.</p>
          <Link to="/arena?autorun=42">Run First Seed-42 Benchmark</Link>
        </div>
      ) : (
        <>
          <div className="gateway-metrics">
            {metrics.map(([label, key, unit]) => (
              <article key={key}>
                <h3>{label}</h3>
                {key === 'eta_mae_minutes' && (
                  <small>Predicted vs. actual</small>
                )}
                <strong
                  aria-label={`Optimized ${format(proof.comparison.optimized[key], unit)}`}
                >
                  {format(proof.comparison.optimized[key], unit)}
                </strong>
                <p>Baseline {format(proof.comparison.baseline[key], unit)}</p>
              </article>
            ))}
          </div>
          <p className="gateway-counts">
            {(['baseline', 'optimized'] as const).map((mode) => (
              <span key={mode}>
                {mode === 'baseline' ? 'Baseline' : 'HyperSpeed'} ·{' '}
                {proof.comparison[mode].delivered_order_count?.toLocaleString(
                  'en-IN',
                ) ?? '—'}{' '}
                delivered ·{' '}
                {proof.comparison[mode].undelivered_order_count?.toLocaleString(
                  'en-IN',
                ) ?? '—'}{' '}
                undelivered ·{' '}
                <GeneratedTotal metrics={proof.comparison[mode]} />
              </span>
            ))}
          </p>
        </>
      )}
    </section>
  );
}
