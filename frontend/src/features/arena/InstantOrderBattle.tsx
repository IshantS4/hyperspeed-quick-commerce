import { useState } from 'react';
import { quickPreset } from '../../api/pairedArenaApi';
import { useArena } from '../../state/ArenaContext';
import { StressScore } from './ChaosStressTest';
import { StoreTransferAlertsTab } from './StoreTransferAlertsTab';

export function QuickFairBattle() {
  const { quick } = useArena();
  const [count, setCount] = useState<50 | 100>(
    quick.simParams.rider_count === 10 ? 100 : 50,
  );
  const { baselineRun, optimizedRun, isRunningSim, simError } = quick;
  return (
    <>
      <section className="arena-surface arena-controls">
        <div className="arena-actions">
          <label>
            Small-order simulation
            <select
              value={count}
              disabled={isRunningSim}
              onChange={(e) => setCount(e.target.value === '50' ? 50 : 100)}
            >
              <option value={50}>Quick 50 Orders (8 Riders · Rain)</option>
              <option value={100}>Quick 100 Orders (10 Riders · Surge)</option>
            </select>
          </label>
          <button
            className="arena-primary"
            disabled={isRunningSim}
            onClick={() => void quick.startPair(quickPreset(count))}
          >
            {isRunningSim ? 'Running…' : 'Run Quick Fair Battle'}
          </button>
          <button onClick={() => void quick.clearBattle()}>Clear Battle</button>
        </div>
        <p>
          Seed #42 · One simulated hour · Separate riders and stock for each
          policy. Surge can add orders. Target duration 2–4s, subject to queue
          and server load.
        </p>
        {simError && <p role="alert">{simError}</p>}
      </section>
      <div className="arena-split">
        <StressScore small mode="baseline" />
        <StressScore small mode="optimized" />
      </div>
      <StoreTransferAlertsTab
        key={(baselineRun?.id ?? '') + ':' + (optimizedRun?.id ?? '')}
        baseline={baselineRun}
        optimized={optimizedRun}
      />
    </>
  );
}
