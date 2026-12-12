import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('the navigation shell', () => {
  it('keeps the active pair in the comparison shortcut and hides manual inputs', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/analytics?b=before&o=after']}>
        <App />
      </MemoryRouter>,
    );
    expect(html).toContain('href="/analytics?b=before&amp;o=after"');
    expect(html).toContain(
      '<details><summary>Advanced: Enter Run IDs manually</summary>',
    );
    expect(html).toContain('value="before"');
    expect(html).toContain('value="after"');
    expect(html).toContain('Loading comparison…');
    expect(html).toContain('Saved Benchmark Runs');
  });
  it('opens the quick simulation comparison and keeps the legacy form on its own route', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/arena']}>
        <App />
      </MemoryRouter>,
    );
    expect(html).toContain('Quick Fair Battle (2–4s)');
    expect(html).toContain('Store Transfer &amp; Replan Alerts');
    expect(html).toContain('Order-by-Order Full Table');
    expect(html).toContain('Run Quick Fair Battle');
    expect(html).toContain('href="/simulation"');
    expect(html).not.toContain('Scenario configuration');
  });
  it('opens the full-day controls unpaced with both policies and the proof drawer', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/arena?mode=stress']}>
        <App />
      </MemoryRouter>,
    );
    for (const text of [
      'Start Paired Stress Test',
      'Load Saved Seed-42 Results',
      'Normal App · Baseline',
      'HyperSpeed · Optimized',
      'Delivery Estimate Accuracy',
      'KPI Charts',
      'Reproducibility Config',
      'Inject Heavy Rain',
    ])
      expect(html).toContain(text);
    expect(html).toMatch(
      /<input type="checkbox"\s*\/>\s*Pace run for live disruptions/,
    );
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Inject Heavy Rain/);
    expect(html).not.toContain('Run Quick Fair Battle');
  });
  it('keeps playback separate from checkout and links back to the overview', () => {
    const ops = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/ops?run_id=private-id']}>
        <App />
      </MemoryRouter>,
    );
    expect(ops).toContain('Read-only playback');
    expect(ops).toContain('Saved simulation route');
    expect(ops).toContain('Legacy Full Overview');
    expect(ops).toContain('Geo-Grid');
    expect(ops).not.toContain('private-id');
    const lab = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/order-demo']}>
        <App />
      </MemoryRouter>,
    );
    expect(lab).toContain('Place Live Order (HyperSpeed)');
    expect(lab).toContain('Refresh ETA');
    expect(lab).toContain('All orders');
  });
  it('opens the fleet tab directly and preserves the legacy detail routes', () => {
    const render = (path: string) =>
      renderToStaticMarkup(
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>,
      );
    expect(render('/network')).toContain('Loading stores');
    expect(render('/network?tab=riders')).toContain('Loading fleet');
    expect(render('/riders/example')).toContain('All riders');
    expect(render('/stores/example')).toContain('All stores');
  });
  it.each([
    ['/', 'HyperSpeed — Same city. A smarter dispatch.'],
    ['/overview', 'Operations Control Room'],
    ['/arena', 'Battle Arena'],
    ['/ops', 'Operations Control Tower'],
    ['/network', 'Network Inspector'],
    ['/order-demo', 'Customer Checkout'],
    ['/orders', 'Orders'],
    ['/stores', 'Stores'],
    ['/riders', 'Riders'],
    ['/live-map', 'Live Map'],
    ['/simulation', 'Simulation'],
    ['/analytics', 'Analytics'],
  ])('renders %s as a direct route', (path, title) => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    );
    expect(html).toContain(`<h1>${title}</h1>`);
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain('aria-label="Switch to light mode"');
    expect(html).toContain('class="app-masthead"');
    const nav =
      html.match(
        /<nav[^>]*aria-label="Primary navigation"[^>]*>.*?<\/nav>/,
      )?.[0] ?? '';
    expect(nav.match(/<a /g)).toHaveLength(6);
    for (const href of [
      '/',
      '/arena',
      '/ops',
      '/order-demo',
      '/network',
      '/analytics',
    ]) {
      expect(nav).toContain(`href="${href}"`);
    }
    expect(nav.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain('Compare Active Runs');
    expect(html).not.toContain('app-dock');
  });
});
