import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { API_BASE_URL } from '../api/client';
import { ApiHealth } from '../features/dashboard/ApiHealth';
import { screens } from './screens';

export function App() {
  return (
    <div className="workspace">
      <aside className="sidebar">
        <NavLink to="/" className="brand">
          <span className="brand-mark" aria-hidden="true">
            H
          </span>
          <span>
            HyperSpeed <small>Quick Commerce</small>
          </span>
        </NavLink>
        <nav className="navigation" aria-label="Main navigation">
          {screens.map(({ path, title }) => (
            <NavLink key={path} to={path} end className="nav-item">
              {title}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer">
          <a href={`${API_BASE_URL}/docs`}>
            API documentation <span aria-hidden="true">↗</span>
          </a>
        </div>
      </aside>

      <main className="main-content" id="main">
        <Routes>
          {screens.map(({ path, title, description }) => (
            <Route
              key={path}
              path={path}
              element={
                <>
                  <header className="screen-heading">
                    <h1>{title}</h1>
                  </header>
                  {path === '/' ? (
                    <ApiHealth description={description} />
                  ) : (
                    <section className="panel empty-panel">
                      <h2>Awaiting data</h2>
                      <p>{description}</p>
                    </section>
                  )}
                </>
              }
            />
          ))}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}
