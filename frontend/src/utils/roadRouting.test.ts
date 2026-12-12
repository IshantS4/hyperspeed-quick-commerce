import { afterEach, expect, it, vi } from 'vitest';
import type { components } from '../types/api';
import { road, savedLegs, type Point } from './roadRouting';
afterEach(() => vi.unstubAllGlobals());
const a: Point = [77, 12],
  store: Point = [77.1, 12],
  customer: Point = [77.2, 12];
it('splits a saved road trace and stops at the chosen customer in a batch', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const route = {
    routing_mode: 'osrm',
    route_geometry: [
      a,
      [77.05, 12],
      store,
      store,
      [77.16, 12],
      customer,
      [77.3, 12],
    ].map(([longitude, latitude]) => ({ longitude, latitude })),
  } as components['schemas']['RoutePlan'];
  const saved = savedLegs(route, store, customer);
  expect(saved.delivery?.at(-1)).toEqual(customer);
  expect((await road(a, store, saved.pickup)).source).toBe('Backend route');
  expect(fetch).not.toHaveBeenCalled();
  expect(
    savedLegs({ ...route, routing_mode: 'local_graph' }, store, customer),
  ).toEqual({ origin: a });
});
it('shares requests, retries malformed providers and caches road results', async () => {
  const fetch = vi.fn(async (url: string) =>
    Response.json(
      url.includes('tomtom')
        ? {}
        : { routes: [{ geometry: { coordinates: [a, store] } }] },
    ),
  );
  vi.stubGlobal('fetch', fetch);
  const request = road(a, store);
  expect(road(a, store)).toBe(request);
  expect((await request).source).toBe('OSRM');
  expect(road(a, store)).toBe(request);
  expect(fetch.mock.calls.filter(([url]) => url.includes('osrm'))).toHaveLength(
    1,
  );
});
it('marks offline estimates and allows retry', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  const first = road(store, customer);
  expect((await first).source).toBe('Offline direct estimate');
  expect(road(store, customer)).not.toBe(first);
});
