import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Bike,
  BookOpen,
  ChartNoAxesCombined,
  CircleUserRound,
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
  NavLink,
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
import { screens } from './screens';
import { timestamp } from './ui';
import { InteractiveGrid } from '../components/InteractiveGrid';
import { useCardTracking } from './useCardTracking';
import './app-shell.css';

type Theme = 'light' | 'dark';
const themeStorageKey = 'hyperspeed-theme';

function getInitialTheme(): Theme {
  if (typeof window === 'undefined') return 'light';
  return window.localStorage.getItem(themeStorageKey) === 'dark'
    ? 'dark'
    : 'light';
}

const icons = {
  '/': LayoutDashboard,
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
      <span className="pill feed-badge" data-status={value} role="status">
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
      <span className="last-update">
        Last updated{' '}
        <time className="mono" dateTime={status.last_updated_at}>
          {timestamp(status.last_updated_at)}
        </time>
      </span>
    </div>
  );
}

function SelectedScreen({ path }: { path: (typeof screens)[number]['path'] }) {
  const { entityId } = useParams();
  const [query] = useSearchParams();
  const orderId = query.get('order_id');
  const runId = query.get('run_id');
  switch (path) {
    case '/':
      return <Overview />;
    case '/live-map':
      return <LiveMap key={orderId} orderId={orderId} runId={runId ?? undefined} />;
    case '/orders':
      return <Orders orderId={orderId} runId={runId} />;
    case '/stores':
      return <Stores storeId={entityId} runId={runId} />;
    case '/riders':
      return <Riders riderId={entityId} runId={runId} />;
    case '/simulation':
      return <Simulation />;
    case '/analytics':
      return <Analytics runId={runId} />;
  }
}

export function App() {
  const location = useLocation();
  const section =
    location.pathname === '/' ? '/' : '/' + location.pathname.split('/')[1];
  const reduce = useReducedMotion();
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const cardTracking = useCardTracking(section);
  useEffect(startFeed, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(themeStorageKey, theme);
  }, [theme]);

  return (
    <div
      className="workspace"
      data-overview={section === '/'}
      data-theme={theme}
    >
      <InteractiveGrid className="interactive-grid" cellSize={44} />
      <header className="app-masthead">
        <NavLink to="/" className="app-brand" aria-label="HyperSpeed Overview">
          <span className="app-brand-mark">
            <Zap size={17} aria-hidden="true" />
          </span>
          <span>
            <strong>HyperSpeed</strong>
            <small>QUICK COMMERCE</small>
          </span>
        </NavLink>
        <div className="app-masthead-actions">
          <FeedBadge />
          <a
            className="app-docs-link"
            href={`${API_BASE_URL}/docs`}
            aria-label="API documentation"
            title="API documentation"
          >
            <BookOpen size={15} aria-hidden="true" />
            <span>API docs</span>
          </a>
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
          <span className="app-avatar" aria-label="Operations workspace">
            <CircleUserRound size={19} aria-hidden="true" />
          </span>
        </div>
      </header>
      <main className="main-content app-main" id="main" {...cardTracking}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={section}
            className="route-transition"
            initial={reduce ? false : { opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 1 } : { opacity: 0, y: -3 }}
            transition={{
              duration: reduce ? 0 : 0.32,
              ease: [0.22, 1, 0.36, 1],
            }}
          >
            <Routes location={location}>
              {screens.map(({ path, title, description }) => {
                const Icon = icons[path];
                return (
                  <Route
                    key={path}
                    path={
                      path === '/stores' || path === '/riders'
                        ? `${path}/:entityId?`
                        : path
                    }
                    element={
                      <div className="screen-page" data-route={path}>
                        {path !== '/' && (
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
                          </header>
                        )}
                        <SelectedScreen path={path} />
                      </div>
                    }
                  />
                );
              })}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </motion.div>
        </AnimatePresence>
      </main>
      <nav className="app-dock" aria-label="Primary navigation">
        {screens.map(({ path, title }) => {
          const Icon = icons[path];
          return (
            <NavLink
              key={path}
              to={path}
              end={path === '/'}
              className={({ isActive }) =>
                `app-dock-link${isActive ? ' active' : ''}`
              }
              aria-label={title}
              title={title}
              data-tooltip={title}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{title}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}
