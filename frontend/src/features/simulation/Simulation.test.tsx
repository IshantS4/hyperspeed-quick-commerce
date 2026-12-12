import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { components } from '../../types/api';
import { RunProgress, Simulation } from './Simulation';
import { RunHistory } from './RunHistory';

const run = {
  id: 'test-run',
  algorithm_version: 'version-7',
  created_at: '2026-12-10T14:00:00Z',
  elapsed_seconds: 3210,
  ended_at: null,
  kpi_summary: null,
  mode: 'baseline',
  progress_percent: 37.5,
  routing_mode: null,
  scenario: null,
  started_at: null,
  status: 'running',
} satisfies components['schemas']['SimulationRun'];

describe('Simulation data', () => {
  it('prefills the requested scenario and offers both modes', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <Simulation />
      </MemoryRouter>,
    );
    expect(html).toContain('Bengaluru Peak Hour — Demo');
    for (const value of [42, 3, 30, 2000, 24])
      expect(html).toContain(`value="${value}"`);
    expect(html).toContain('Run baseline');
    expect(html).toContain('Run optimized');
  });

  it('exposes loading, empty and error states for progress', () => {
    const markup = (loading: boolean, error?: string) =>
      renderToStaticMarkup(
        <RunProgress
          loading={loading}
          error={error}
          injecting={false}
          onDisrupt={vi.fn()}
        />,
      );
    expect(markup(true)).toContain('Loading run progress…');
    expect(markup(false)).toContain(
      'Launch a simulation or select a saved run.',
    );
    const failed = markup(false, 'Run unavailable');
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('Run unavailable');
  });

  it('uses reported progress and only enables disruptions for a running run', () => {
    const markup = (
      record: typeof run | components['schemas']['SimulationRun'],
    ) =>
      renderToStaticMarkup(
        <RunProgress
          run={record}
          loading={false}
          injecting={false}
          onDisrupt={vi.fn()}
          onStop={vi.fn()}
        />,
      );
    expect(markup(run)).toContain('value="37.5"');
    expect(markup(run)).not.toContain('disabled=""');
    expect(markup(run)).toContain('Stop simulation');
    expect(markup({ ...run, status: 'queued' })).toContain('Stop simulation');
    expect(markup({ ...run, status: 'cancelled' })).not.toContain(
      'Stop simulation',
    );
    expect(markup({ ...run, status: 'cancelled' })).toContain('Stopped');
    expect(
      markup({ ...run, status: 'completed', progress_percent: 100 }),
    ).toContain('disabled=""');
  });

  it('renders saved run metadata and has a separate empty history state', () => {
    const markup = (items: components['schemas']['SimulationRun'][]) =>
      renderToStaticMarkup(
        <MemoryRouter>
          <RunHistory
            data={{ items, total: items.length, page: 1, page_size: 10 }}
            page={1}
            size={10}
            onSelect={vi.fn()}
            onPage={vi.fn()}
          />
        </MemoryRouter>,
      );
    expect(markup([run])).toContain('version-7');
    const saved = markup([
      { ...run, algorithm_version: 'phase4-2/dispatch-1' },
    ]);
    expect(saved).toContain('HyperSpeed Engine v4.2');
    expect(saved).toContain('View Config');
    expect(saved).toContain('Copy Run ID');
    expect(saved).not.toContain('>test-run<');
    expect(markup([])).toContain('No saved runs');
  });
});
