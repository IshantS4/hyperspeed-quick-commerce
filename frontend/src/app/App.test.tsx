import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('the navigation shell', () => {
  it.each([
    ['/', 'Operations Control Room'],
    ['/orders', 'Orders'],
    ['/stores', 'Stores'],
    ['/riders', 'Riders'],
    ['/live-map', 'Live Map'],
    ['/battle-arena', 'Battle Arena'],
    ['/analytics', 'Analytics'],
  ])('renders %s as a direct route', (path, title) => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    );
    expect(html).toContain(`<h1>${title}</h1>`);
    expect(html).toContain('data-theme="light"');
    expect(html).toContain('aria-label="Switch to dark mode"');
    expect(html).toContain('class="app-masthead"');
    expect(html.match(/class="app-dock-link/g)).toHaveLength(7);
    expect(html).toContain(`href="${path}"`);
    expect(html).toContain('aria-current="page"');
  });
});
