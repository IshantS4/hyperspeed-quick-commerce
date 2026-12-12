import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { defaults, isActive } from '../../api/pairedArenaApi';
import { useArena } from '../../state/ArenaContext';
import { QuickFairBattle } from './InstantOrderBattle';
import { ChaosStressTest, QueueControl } from './ChaosStressTest';
import './arena.css';

export function BattleArena() {
  const [params, setParams] = useSearchParams();
  const auto = params.get('autorun') === '42';
  const stress = auto || params.get('mode') === 'stress';
  const { startPair, baselineRun, optimizedRun, quick } = useArena();
  const launched = useRef(false);
  const active = isActive(baselineRun) || isActive(optimizedRun);
  useEffect(() => {
    if (!auto || launched.current) return;
    launched.current = true;
    setParams({ mode: 'stress' }, { replace: true });
    void startPair({ ...defaults, paced: false });
  }, [auto, setParams, startPair]);
  return (
    <div className="arena-page">
      <header className="arena-heading">
        <h1>Battle Arena</h1>
        <Link to="/simulation">Simulation &amp; saved runs ↗</Link>
      </header>
      <div
        className="arena-tabs arena-modes"
        role="group"
        aria-label="Battle mode"
      >
        <button aria-pressed={!stress} onClick={() => setParams({})}>
          Quick Fair Battle (2–4s) {quick.isRunningSim ? ' · Active' : ''}
        </button>
        <button
          aria-pressed={stress}
          onClick={() => setParams({ mode: 'stress' })}
        >
          Full-Day Rain &amp; Chaos Stress Test (Seed-42)
          {active ? ' · Active' : ''}
        </button>
      </div>
      <QueueControl />
      {stress ? <ChaosStressTest /> : <QuickFairBattle />}
    </div>
  );
}
