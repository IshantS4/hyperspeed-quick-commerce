import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  ChartNoAxesCombined,
  FlaskConical,
  LayoutDashboard,
  Map,
  Package,
  PanelLeft,
  Store,
  Bike,
  Zap,
  BookOpen,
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
import {
  loadSummary,
  startFeed,
  useFeedStatus,
  useSnapshot,
} from '../api/operationsFeed';
import { ApiHealth } from '../features/dashboard/ApiHealth';
import { LiveMap } from '../features/live-map/LiveMap';
import { Orders } from '../features/orders/Orders';
import { Riders } from '../features/riders/Riders';
import { Stores } from '../features/stores/Stores';
import { screens } from './screens';
import { timestamp } from './ui';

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

function Overview() {
  const snapshot = useSnapshot('summary', loadSummary);
  const data = snapshot?.data;
  const metrics = [
    { title: 'Active orders', value: data?.active_order_count, Icon: Package },
    {
      title: 'Available riders',
      value: data?.available_rider_count,
      Icon: Bike,
      tone: 'cyan',
    },
    {
      title: 'Open stores',
      value: data?.open_store_count,
      Icon: Store,
      tone: 'gold',
    },
    {
      title: 'SLA at risk',
      value: data?.sla_at_risk_order_count,
      Icon: Activity,
      tone: 'violet',
    },
  ];
  return (
    <div className="stack">
      <div className="metrics">
        {metrics.map(({ title, value, Icon, tone }) => (
          <section key={title} className="panel metric" data-tone={tone}>
            <h2>{title}</h2>
            <Icon size={17} />
            <strong className="mono">{value ?? '—'}</strong>
          </section>
        ))}
      </div>
      {snapshot?.error && (
        <p className="notice error" role="alert">
          {snapshot.error}
        </p>
      )}
      <ApiHealth description={screens[0].description} />
    </div>
  );
}

function SelectedScreen({ path }: { path: (typeof screens)[number]['path'] }) {
  const { entityId } = useParams();
  const [query] = useSearchParams();
  const orderId = query.get('order_id');
  switch (path) {
    case '/':
      return <Overview />;
    case '/live-map':
      return <LiveMap key={orderId} orderId={orderId} />;
    case '/orders':
      return <Orders orderId={orderId} />;
    case '/stores':
      return <Stores storeId={entityId} />;
    case '/riders':
      return <Riders riderId={entityId} />;
    default:
      return (
        <section className="panel">
          <div className="panel-header">
            <h2>Awaiting data</h2>
          </div>
          <p className="notice">
            {screens.find((screen) => screen.path === path)?.description}
          </p>
        </section>
      );
  }
}

export function App() {
  const [collapsed, setCollapsed] = useState(false);
  const location = useLocation();
  const section =
    location.pathname === '/' ? '/' : '/' + location.pathname.split('/')[1];
  const active = screens.find((screen) => screen.path === section);
  const reduce = useReducedMotion();
  useEffect(startFeed, []);

  return (
    <div className="workspace" data-collapsed={collapsed}>
      <aside className="sidebar">
        <NavLink
          to="/"
          className="brand"
          aria-label="HyperSpeed Quick Commerce"
        >
          <span className="brand-mark">
            <Zap size={19} aria-hidden="true" />
          </span>
          <span className="sidebar-text">
            HyperSpeed <small>Quick Commerce</small>
          </span>
        </NavLink>
        <nav className="navigation" aria-label="Main navigation">
          {[
            {
              title: 'Operations',
              paths: ['/', '/live-map', '/orders', '/stores', '/riders'],
            },
            { title: 'Optimization', paths: ['/simulation', '/analytics'] },
          ].map((group) => (
            <div className="nav-group" key={group.title}>
              <p className="nav-group-title sidebar-text">{group.title}</p>
              {group.paths.map((path) => {
                const screen = screens.find((item) => item.path === path)!;
                const Icon = icons[screen.path];
                const tone =
                  path === '/stores'
                    ? 'gold'
                    : path === '/riders'
                      ? 'cyan'
                      : path === '/live-map' || group.title === 'Optimization'
                        ? 'violet'
                        : undefined;
                return (
                  <NavLink
                    key={path}
                    to={path}
                    end={path === '/'}
                    className="nav-item"
                    data-tone={tone}
                    title={screen.title}
                    aria-label={screen.title}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <span className="sidebar-text">{screen.title}</span>
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
        <a
          className="nav-item sidebar-footer"
          href={`${API_BASE_URL}/docs`}
          title="API documentation"
          aria-label="API documentation"
        >
          <BookOpen size={16} aria-hidden="true" />
          <span className="sidebar-text">API documentation</span>
        </a>
      </aside>

      <div className="page">
        <header className="topbar">
          <div className="topbar-title">
            <button
              className="icon-button"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed((value) => !value)}
            >
              <PanelLeft size={17} aria-hidden="true" />
            </button>
            <span>{active?.title ?? 'Operations'}</span>
          </div>
          <FeedBadge />
        </header>
        <main className="main-content" id="main">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={section}
              initial={reduce ? false : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 1 } : { opacity: 0 }}
              transition={{ duration: reduce ? 0 : 0.14 }}
            >
              <Routes location={location}>
                {screens.map(({ path, title }) => (
                  <Route
                    key={path}
                    path={
                      path === '/stores' || path === '/riders'
                        ? `${path}/:entityId?`
                        : path
                    }
                    element={
                      <>
                        <header className="screen-heading">
                          <h1>{title}</h1>
                        </header>
                        <SelectedScreen path={path} />
                      </>
                    }
                  />
                ))}
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
