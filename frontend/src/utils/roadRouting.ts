import type { components } from '../types/api';

type Coordinate = components['schemas']['Coordinate'];
export type Point = [number, number];
export const point = ({ longitude, latitude }: Coordinate): Point => [
  longitude,
  latitude,
];
export const mapKey = import.meta.env.VITE_TOMTOM_MAP_KEY?.trim() ?? '';
export type Leg = {
  points: Point[];
  source:
    | 'Backend route'
    | 'TomTom'
    | 'OSRM'
    | 'Offline direct estimate'
    | 'Nearest store reference';
};
const cache = new Map<string, Promise<Leg>>();
const timeoutMs = 5000;

function valid(points: Point[]) {
  return (
    Array.isArray(points) &&
    points.length >= 2 &&
    points.every(
      (p) =>
        Array.isArray(p) &&
        Number.isFinite(p[0]) &&
        Math.abs(p[0]) <= 180 &&
        Number.isFinite(p[1]) &&
        Math.abs(p[1]) <= 90,
    )
  );
}

// Geometry is for replay only. Never feed these distances into simulation results.
export function metres(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a[1] - b[1]) * rad) / 2) ** 2 +
    Math.cos(a[1] * rad) *
      Math.cos(b[1] * rad) *
      Math.sin(((a[0] - b[0]) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

async function requestRoad(a: Point, b: Point): Promise<Leg> {
  const locations = [a, b].map(([lng, lat]) => lat + ',' + lng).join(':');
  for (const source of ['TomTom', 'OSRM'] as const) {
    if (source === 'TomTom' && !mapKey) continue;
    const url =
      source === 'TomTom'
        ? 'https://api.tomtom.com/routing/1/calculateRoute/' +
          locations +
          '/json?travelMode=car&traffic=false&routeRepresentation=polyline&key=' +
          encodeURIComponent(mapKey)
        : 'https://router.project-osrm.org/route/v1/driving/' +
          a.join(',') +
          ';' +
          b.join(',') +
          '?overview=full&geometries=geojson';
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) continue;
      const route = (await response.json()).routes[0];
      const points: Point[] =
        source === 'TomTom'
          ? route.legs[0].points.map(point)
          : route.geometry.coordinates;
      if (valid(points)) return { points, source };
    } catch {
      /* Try the next provider on timeout, network or malformed data. */
    }
  }
  return { points: [a, b], source: 'Offline direct estimate' };
}

export function road(a: Point, b: Point, saved?: Point[]): Promise<Leg> {
  if (saved && valid(saved))
    return Promise.resolve({ points: saved, source: 'Backend route' });
  const key = a.join(',') + ';' + b.join(',');
  const hit = cache.get(key);
  if (hit) return hit;
  const pending = requestRoad(a, b).then((leg) => {
    if (leg.source === 'Offline direct estimate') cache.delete(key);
    return leg;
  });
  if (cache.size >= 512) cache.delete(cache.keys().next().value!);
  cache.set(key, pending);
  return pending;
}

// The planner can also return just the stop coordinates, including duplicate
// pickup points. These are waypoints, not a road trace.
export function savedLegs(
  route: components['schemas']['RoutePlan'] | undefined,
  store: Point,
  customer: Point,
) {
  const points = route?.route_geometry?.map(point) ?? [];
  if (!valid(points)) return {};
  function closest(target: Point, from: number) {
    let best = from;
    for (let i = from + 1; i < points.length; i++)
      if (metres(points[i]!, target) < metres(points[best]!, target)) best = i;
    return best;
  }
  const pickup = closest(store, 0);
  const end = closest(customer, pickup);
  const tolerance = 150;
  if (metres(points[pickup]!, store) > tolerance) return {};
  // Local graph geometry follows a synthetic grid. Keep its recorded
  // origin, then request street geometry for display.
  if (route?.routing_mode !== 'osrm')
    return { origin: pickup > 0 ? points[0] : undefined };
  const trace = (path: Point[]) =>
    new Set(path.map((p) => p.join(','))).size > 2 ? path : undefined;
  return {
    pickup: trace(points.slice(0, pickup + 1)),
    delivery:
      metres(points[end]!, customer) <= tolerance
        ? trace(points.slice(pickup, end + 1))
        : undefined,
  };
}
