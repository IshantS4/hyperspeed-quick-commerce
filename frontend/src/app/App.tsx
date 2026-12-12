import { NetworkInspector } from '../features/network/NetworkInspector';
import { OperationsTower } from '../features/ops/OperationsTower';
import { OrderEtaLab } from '../features/order-demo/OrderEtaLab';
import { BattleArena } from '../features/arena/BattleArena';
import { ArenaProvider, useArena } from '../state/ArenaContext';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Bike,
  BookOpen,
  ChartNoAxesCombined,
  GitCompareArrows,
  FlaskConical,
  LayoutDashboard,
  Map,
  Moon,
  Package,
  Sun,
  Store,
  Zap,
} from 'lucide-react';
import {
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { API_BASE_URL } from '../api/client';
import { startFeed, useFeedStatus } from '../api/operationsFeed';
import { Overview } from '../features/dashboard/Overview';
import { Simulation } from '../features/simulation/Simulation';
import { Analytics } from '../features/analytics/Analytics';
import { LiveMap } from '../features/live-map/LiveMap';
import { Orders } from '../features/orders/Orders';
import { Riders } from '../features/riders/Riders';
import { Stores } from '../features/stores/Stores';
import { LandingPage } from '../features/landing/LandingPage';
import { DispatchPanel } from '../features/dashboard/DispatchPanel';
import { screens, tabs } from './screens';
import { timestamp } from './ui';
import { InteractiveGrid } from '../components/InteractiveGrid';
import './app-shell.css';

type Theme = 'light' | 'dark';
const themeStorageKey = 'hyperspeed-theme';

function getInitialTheme(): Theme {
  return typeof window !== 'undefined' &&
    window.localStorage.getItem(themeStorageKey) === 'light'
    ? 'light'
    : 'dark';
}

const icons = {
  '/overview': LayoutDashboard,
  '/orders': Package,
  '/stores': Store,
  '/riders': Bike,
  '/live-map': Map,
  '/simulation': FlaskConical,
  '/analytics': ChartNoAxesCombined,
};

function FeedBadge() {
  const status = useFeedStatus();
  const reduce = useReducedMotion();
  const value =
    status.connection === 'connected' ? (status.mode ?? 'degraded') : 'stale';
  const pulse = value === 'live' || value === 'simulation';
  return (
    <div className="feed-status">
      <span
        className="feed-badge"
        title={`Last updated ${timestamp(status.last_updated_at)}`}
        data-status={value}
        role="status"
      >
        <motion.i
          className="status-dot"
          aria-hidden="true"
          animate={
            pulse && !reduce ? { opacity: [1, 0.45, 1] } : { opacity: 1 }
          }
          transition={
            pulse && !reduce
              ? { duration: 2.4, repeat: Infinity }
              : { duration: 0 }
          }
        />
        {value.toUpperCase()}
      </span>
    </div>
  );
}

function SelectedScreen({ path }: { path: (typeof screens)[number]['path'] }) {
  const arena = useArena();
  const { entityId } = useParams();
  const [query] = useSearchParams();
  const orderId = query.get('order_id');
  const runId = query.get('run_id');
  switch (path) {
    case '/overview':
      return (
        <>
          <DispatchPanel />
          <Overview />
        </>
      );
    case '/live-map':
      return (
        <LiveMap key={orderId} orderId={orderId} runId={runId ?? undefined} />
      );
    case '/orders':
      return <Orders orderId={orderId} runId={runId} />;
    case '/stores':
      return <Stores storeId={entityId} />;
    case '/riders':
      return <Riders riderId={entityId} />;
    case '/simulation':
      return <Simulation arena={arena} />;
    case '/analytics': {
      const { baselineRun, optimizedRun } = arena;
      if (
        baselineRun &&
        optimizedRun &&
        query.get('b') === baselineRun.id &&
        query.get('o') === optimizedRun.id &&
        [baselineRun, optimizedRun].some(
          (run) => run.status === 'running' || run.status === 'queued',
        )
      ) {
        return (
          <section className="panel phase-content stack" role="status">
            <h2>Waiting for both runs to finish</h2>
            <p>
              Baseline · {baselineRun.status} ·{' '}
              {baselineRun.progress_percent.toFixed(1)}%
            </p>
            <p>
              HyperSpeed · {optimizedRun.status} ·{' '}
              {optimizedRun.progress_percent.toFixed(1)}%
            </p>
            {arena.simError && <p>{arena.simError}</p>}
            <Link className="button" to="/arena">
              Manage runs
            </Link>
            <Link className="button" to="/analytics">
              Compare saved runs
            </Link>
          </section>
        );
      }
      return <Analytics />;
    }
  }
}

export function App() {
  return (
    <ArenaProvider>
      <CommandShell />
    </ArenaProvider>
  );
}
function CommandShell() {
  const { baselineRun, optimizedRun } = useArena();

  const location = useLocation();
  const [params] = useSearchParams();
  const pairReady =
    baselineRun &&
    optimizedRun &&
    ![baselineRun, optimizedRun].some(
      (run) => run.status === 'cancelled' || run.status === 'failed',
    );
  const b = pairReady ? baselineRun.id : params.get('b');
  const o = pairReady ? optimizedRun.id : params.get('o');
  const compareUrl =
    b && o ? '/analytics?' + new URLSearchParams({ b, o }) : '/analytics';
  const section =
    location.pathname === '/' ? '/' : '/' + location.pathname.split('/')[1];
  const reduce = useReducedMotion();
  const activeTab = tabs.find(
    (tab) =>
      tab.path === section ||
      tab.screen === section ||
      (section === '/overview' && tab.path === '/ops') ||
      (section === '/riders' && tab.path === '/network'),
  );
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  useEffect(startFeed, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(themeStorageKey, theme);
  }, [theme]);

  return (
    <div
      className="workspace"
      data-overview={section === '/overview'}
      data-theme={theme}
    >
      <InteractiveGrid className="interactive-grid" cellSize={44} />
      <header className="app-masthead">
        <Link to="/" className="app-brand" aria-label="HyperSpeed home">
          <span className="app-brand-mark">
            <Zap size={17} aria-hidden="true" />
          </span>
          <strong>HyperSpeed</strong>
        </Link>
        <nav className="command-tabs" aria-label="Primary navigation">
          {tabs.map((tab) => (
            <Link
              key={tab.path}
              to={tab.path}
              aria-current={activeTab === tab ? 'page' : undefined}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
        <div className="app-masthead-actions">
          <FeedBadge />
          <Link
            className="compare-shortcut"
            to={compareUrl}
            aria-label="Compare Active Runs"
            title="Compare Active Runs"
          >
            <GitCompareArrows size={16} />
            <span>Compare Active Runs</span>
          </Link>
          <button
            type="button"
            className="app-theme-toggle"
            aria-label={
              theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
            }
            aria-pressed={theme === 'dark'}
            title={
              theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
            }
            onClick={() =>
              setTheme((current) => (current === 'dark' ? 'light' : 'dark'))
            }
          >
            {theme === 'dark' ? (
              <Sun size={16} aria-hidden="true" />
            ) : (
              <Moon size={16} aria-hidden="true" />
            )}
          </button>
          <a
            className="app-docs-link"
            href={`${API_BASE_URL}/docs`}
            aria-label="API documentation"
            title="API documentation"
          >
            <BookOpen size={18} />
          </a>
        </div>
      </header>
      <main className="main-content app-main" id="main">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={section}
            className="route-transition"
            initial={
              reduce || section === '/ops' ? false : { opacity: 0, y: 5 }
            }
            animate={{ opacity: 1, y: 0 }}
            exit={
              reduce || section === '/ops'
                ? { opacity: 1 }
                : { opacity: 0, y: -3 }
            }
            transition={{
              duration: reduce ? 0 : 0.32,
              ease: [0.22, 1, 0.36, 1],
            }}
          >
            <Routes location={location}>
              <Route path="/" element={<LandingPage />} />
              <Route path="/network" element={<NetworkInspector />} />
              <Route path="/ops" element={<OperationsTower />} />
              <Route path="/order-demo" element={<OrderEtaLab />} />
              <Route path="/arena" element={<BattleArena />} />
              {screens.flatMap(({ path, title, description }) => {
                const Icon = icons[path];
                const alias = tabs.find((tab) => tab.screen === path)?.path;
                return (
                  alias &&
                  alias !== path &&
                  !['/arena', '/ops', '/order-demo', '/network'].includes(alias)
                    ? [path, alias]
                    : [path]
                ).map((route) => (
                  <Route
                    key={route}
                    path={
                      route === '/stores' || route === '/riders'
                        ? `${path}/:entityId?`
                        : route
                    }
                    element={
                      <div className="screen-page" data-route={path}>
                        {path !== '/overview' && (
                          <header className="screen-heading">
                            <span
                              className="screen-heading-mark"
                              aria-hidden="true"
                            >
                              <Icon size={19} />
                            </span>
                            <div className="screen-heading-copy">
                              <span className="screen-eyebrow">
                                HYPERSPEED · BENGALURU OPERATIONS
                              </span>
                              <h1>{title}</h1>
                              <p>{description}</p>
                            </div>
                            {path === '/live-map' && (
                              <Link className="button" to="/overview">
                                Overview &amp; dispatch
                              </Link>
                            )}
                            {path === '/stores' && (
                              <Link className="button" to="/riders">
                                Riders
                              </Link>
                            )}
                            {path === '/riders' && (
                              <Link className="button" to="/stores">
                                Stores
                              </Link>
                            )}
                          </header>
                        )}
                        <SelectedScreen path={path} />
                      </div>
                    }
                  />
                ));
              })}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}
