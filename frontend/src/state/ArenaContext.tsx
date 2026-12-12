import {
  preferredPairs,
  firstCompatible,
} from '../features/analytics/runPairs';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useSnapshot, invalidateRun } from '../api/operationsFeed';
import * as arena from '../api/pairedArenaApi';
import type { Run, SimParams, Disruption } from '../api/pairedArenaApi';

function useTrackedRun(quick: boolean) {
  const [seed, setRun] = useState<Run>();
  const id = arena.isActive(seed) ? seed?.id : undefined;
  const load = useCallback(
    async (signal: AbortSignal) =>
      id ? arena.fetchRun(id, signal) : undefined,
    [id],
  );
  const snapshot = useSnapshot(
    'simulation',
    load,
    id ? (quick ? 800 : 3000) : undefined,
    id,
  );
  const run = snapshot?.data ?? seed;
  useEffect(() => {
    if (snapshot?.data && !arena.isActive(snapshot.data)) setRun(snapshot.data);
  }, [snapshot?.data]);
  return { run, setRun, error: snapshot?.error };
}

function useSimulationPair(quick = false) {
  const [simParams, setSimParams] = useState<SimParams>({
    ...arena.defaults,
    paced: false,
  });
  const {
    run: baselineRun,
    setRun: setBaseline,
    error: baselineError,
  } = useTrackedRun(quick);
  const {
    run: optimizedRun,
    setRun: setOptimized,
    error: optimizedError,
  } = useTrackedRun(quick);
  const [simError, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const generation = useRef(0);
  const isRunningSim =
    busy || arena.isActive(baselineRun) || arena.isActive(optimizedRun);
  const [saved, setSaved] =
    useState<Awaited<ReturnType<typeof arena.fetchPairedComparison>>>();
  const b = baselineRun?.status === 'completed' ? baselineRun.id : undefined;
  const o = optimizedRun?.status === 'completed' ? optimizedRun.id : undefined;
  const load = useCallback(
    async (signal: AbortSignal) =>
      b && o && !saved ? arena.fetchPairedComparison(b, o, signal) : undefined,
    [b, o, saved],
  );
  const comparison = useSnapshot(
    'simulation',
    load,
    b && o ? 30000 : undefined,
  );
  const [loadingSaved, setLoadingSaved] = useState(false);
  async function loadSaved() {
    if (lock.current || isRunningSim) return;
    lock.current = true;
    setBusy(true);
    const epoch = ++generation.current;
    setLoadingSaved(true);
    setError('');
    try {
      const signal = AbortSignal.timeout(30000);
      const pairs = await preferredPairs(signal);
      const match = await firstCompatible(
        pairs.filter((pair) => pair.seed === 42 && pair.duration === 86400),
        signal,
      );
      if (generation.current !== epoch) return;
      if (!match) {
        setError(
          'No compatible completed Seed-42 pair found. Start a paired stress test to create one.',
        );
        return;
      }
      const data = match.comparison;
      const [before, after] = await Promise.all([
        arena.fetchRun(data.baseline_run_id, signal),
        arena.fetchRun(data.optimized_run_id, signal),
      ]);
      if (generation.current !== epoch) return;
      setBaseline(before);
      setOptimized(after);
      setSaved(data);
    } catch {
      if (generation.current !== epoch) return;
      setError(
        'Saved results unavailable. Check the API connection and retry.',
      );
    } finally {
      if (generation.current === epoch) {
        lock.current = false;
        setBusy(false);
      }
      setLoadingSaved(false);
    }
  }
  const startPair = useCallback(
    async (params: SimParams) => {
      if (lock.current || isRunningSim) return;
      lock.current = true;
      setBusy(true);
      setError('');
      setSaved(undefined);
      setBaseline(undefined);
      setOptimized(undefined);
      const epoch = ++generation.current;
      setSimParams(params);
      try {
        return await arena.startPairedSimulationRuns(params, (run) => {
          if (generation.current !== epoch) {
            if (arena.isActive(run))
              void arena.stopSimulationRun(run.id).catch(() => {
                if (generation.current === epoch + 1)
                  setError('Check the queue. Could not confirm cancellation.');
              });
            throw new Error('Battle cleared');
          }
          if (run.mode === 'baseline') setBaseline(run);
          else setOptimized(run);
        });
      } catch {
        if (generation.current !== epoch) return;
        setError(
          'The pair could not be started in full. Check saved runs before retrying.',
        );
      } finally {
        if (generation.current === epoch) {
          lock.current = false;
          setBusy(false);
        }
      }
    },
    [isRunningSim, setBaseline, setOptimized],
  );

  const runs = [baselineRun, optimizedRun].filter((run): run is Run => !!run);
  async function clearBattle() {
    const epoch = ++generation.current;
    setBaseline(undefined);
    setOptimized(undefined);
    setSaved(undefined);
    setError('');
    setLoadingSaved(false);
    lock.current = false;
    setBusy(false);
    const stopped = await arena.stopAllActiveRuns(runs);
    if (
      generation.current === epoch &&
      stopped.some((r) => r.status === 'rejected')
    )
      setError('Could not confirm cancellation. Check the queue.');
  }
  const activeSimAlerts = runs.flatMap((run) =>
    (run.disruptions ?? []).map((event) => ({ ...event, mode: run.mode })),
  );
  async function stopActiveRuns(onlyId?: string) {
    if (lock.current) return;
    const epoch = generation.current;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const results = await arena.stopAllActiveRuns(
        runs.filter((run) => !onlyId || onlyId === run.id),
      );
      if (generation.current !== epoch) return;
      for (const result of results) {
        if (result.status === 'fulfilled') {
          const run = result.value;
          if (run.id === baselineRun?.id) setBaseline(run);
          if (run.id === optimizedRun?.id) setOptimized(run);
        } else
          setError(
            'A stop could not be confirmed. Checking current run status.',
          );
      }
      runs.forEach((run) => invalidateRun(run.id));
    } finally {
      if (generation.current === epoch) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  async function injectDisruption(type: Disruption) {
    if (!baselineRun || !optimizedRun || lock.current) return;
    const epoch = generation.current;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const results = await arena.injectPairedDisruption(
        baselineRun.id,
        optimizedRun.id,
        type,
      );
      if (generation.current !== epoch) return;
      if (results.some((r) => r.status === 'rejected'))
        setError('Some disruption requests could not be confirmed.');
      else if (results.every((r) => r.status === 'fulfilled' && !r.value))
        setError(
          'Neither run was running. Queued runs cannot receive disruptions.',
        );
      runs.forEach((run) => invalidateRun(run.id));
    } finally {
      if (generation.current === epoch) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  return {
    clearBattle,
    simParams,
    setSimParams,
    baselineRun,
    optimizedRun,
    isRunningSim,
    simBusy: busy,
    activeSimAlerts,
    loadSaved,
    loadingSaved,
    isSaved: !!saved,
    comparisonResult: saved ?? comparison?.data,
    simError:
      simError ||
      (baselineError || optimizedError
        ? 'Run status unavailable. Retrying…'
        : comparison?.error),
    startPair,
    stopActiveRuns,
    injectDisruption,
  };
}

export type BattlePair = { baselineRun?: Run; optimizedRun?: Run };
const storageKey = 'hyperspeed.latestBattle';
export function rememberedBattle(): string[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(ids) &&
      ids.length <= 2 &&
      ids.every((id) => typeof id === 'string')
      ? ids
      : [];
  } catch {
    return [];
  }
}

export function currentBattle(...pairs: BattlePair[]): BattlePair | undefined {
  const time = (p: BattlePair) =>
    Math.max(
      ...[p.baselineRun, p.optimizedRun].map((r) =>
        r ? Date.parse(r.created_at) || 0 : 0,
      ),
    );
  const active = (p: BattlePair) =>
    Number(arena.isActive(p.baselineRun) || arena.isActive(p.optimizedRun));
  return pairs
    .filter((p) => p.baselineRun || p.optimizedRun)
    .sort((a, b) => active(b) - active(a) || time(b) - time(a))[0];
}

type ArenaState = {
  battle?: BattlePair;
  quick: ReturnType<typeof useSimulationPair>;
} & ReturnType<typeof useSimulationPair>;
const ArenaContext = createContext<ArenaState | null>(null);
export function ArenaProvider({ children }: { children: ReactNode }) {
  const quick = useSimulationPair(true);
  const simulation = useSimulationPair();
  const battle = currentBattle(quick, simulation);
  const baseline = battle?.baselineRun?.id,
    optimized = battle?.optimizedRun?.id;
  const remembered = useRef(false);
  useEffect(() => {
    try {
      if (baseline || optimized) {
        sessionStorage.setItem(
          storageKey,
          JSON.stringify([baseline, optimized].filter(Boolean)),
        );
        remembered.current = true;
      } else if (remembered.current) sessionStorage.removeItem(storageKey);
    } catch {
      /* Storage may be disabled. The in-memory selection still works. */
    }
  }, [baseline, optimized]);
  return (
    <ArenaContext.Provider value={{ quick, ...simulation, battle }}>
      {children}
    </ArenaContext.Provider>
  );
}
export function useArena() {
  const value = useContext(ArenaContext);
  if (!value) throw new Error('ArenaProvider is missing.');
  return value;
}
