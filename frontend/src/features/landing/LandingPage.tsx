import { ArrowRight, RadioTower, Route, Store } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import { LiveProofStrip } from './LiveProofStrip';
import './landing.css';

const loadHealth = async (signal: AbortSignal) =>
  (await apiClient.GET('/api/v1/health', { signal })).data;

function HealthStrip() {
  const result = useSnapshot('summary', loadHealth);
  const health = result?.data;
  const online =
    !result?.error &&
    health?.ready &&
    health.status === 'ok' &&
    health.dependencies?.postgres === 'available' &&
    health.dependencies.redis === 'available';
  return (
    <div className="gateway-health" role="status" data-online={!!online}>
      {!result
        ? 'Checking API…'
        : result.error || !health
          ? 'API unavailable'
          : online
            ? 'API online · Postgres + Redis OK'
            : 'Degraded fallback mode'}
    </div>
  );
}

export function LandingPage() {
  return (
    <div className="gateway">
      <HealthStrip />
      <h1>HyperSpeed — Same city. A smarter dispatch.</h1>
      <p>
        Compare nearest-store dispatch with HyperSpeed, which checks stock and
        workload, groups compatible orders and matches riders to routes.
      </p>
      <div className="gateway-actions">
        <Link to="/arena">
          Launch Live Battle Arena <ArrowRight size={18} />
        </Link>
        <Link to="/ops">
          <RadioTower size={18} /> Open Operations Tower
        </Link>
      </div>
      <section aria-label="Dispatch policies" className="gateway-policies">
        <article>
          <h2>
            <Store size={21} />
            Normal App (Baseline)
          </h2>
          <p>Nearest Store → First Rider → Solo Trip</p>
        </article>
        <article>
          <h2>
            <Route size={21} />
            HyperSpeed (Optimized)
          </h2>
          <p>
            Search nearby stores → Check stock and workload → Group orders →
            Match riders → Plan routes
          </p>
        </article>
      </section>
      <LiveProofStrip />
    </div>
  );
}
