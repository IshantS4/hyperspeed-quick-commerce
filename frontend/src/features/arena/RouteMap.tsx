import { useEffect, useRef, useState } from 'react';
import type { Map as MapLibre } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { mapKey, type Point, type Leg } from '../../utils/roadRouting';
import type { Replay } from './OrderRouteCompareModal';

type Project = (point: Point) => { x: number; y: number };
export function locations({ side, start, pickup, delivery }: Replay) {
  return [
    side.customer,
    ...(start ? [start] : []),
    ...(side.store ? [side.store] : []),
    ...(pickup?.points ?? []),
    ...(delivery?.points ?? []),
  ];
}
export type Clock = {
  bounds: Point[];
  fraction: number;
  listeners: Set<() => void>;
};

export function RouteMap({
  replay,
  progress,
}: {
  replay: Replay;
  progress: Clock;
}) {
  const container = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [degraded, setDegraded] = useState(false);
  const { side, start, pickup, delivery } = replay;
  const reference = delivery?.source === 'Nearest store reference';
  useEffect(() => {
    const host = container.current!,
      overlay = svg.current!;
    const points = progress.bounds;
    const lng = points.map((p) => p[0]),
      lat = points.map((p) => p[1]);
    const west = Math.min(...lng),
      east = Math.max(...lng),
      south = Math.min(...lat),
      north = Math.max(...lat);
    setDegraded(false);
    let map: MapLibre | undefined,
      disposed = false;
    const scooter = overlay.querySelector<SVGGElement>('.moving-rider');
    const store = overlay.querySelector<SVGGElement>('.store-pin');
    function track(name: string, leg: Leg | undefined, project: Project) {
      if (!leg) return;
      const path = overlay.querySelector<SVGPathElement>('.' + name)!;
      const trail = overlay.querySelector<SVGPathElement>(
        '.' + name + '-trail',
      );
      const d = leg.points
        .map((p) => {
          const { x, y } = project(p);
          return x + ',' + y;
        })
        .join(' L');
      path.setAttribute('d', 'M' + d);
      trail?.setAttribute('d', 'M' + d);
      const length = path.getTotalLength();
      return (t: number) => {
        if (trail) trail.style.strokeDashoffset = String(1 - t);
        return path.getPointAtLength(t * length);
      };
    }
    let draw = () => {};
    const tick = () => draw();
    function render(project: Project) {
      const pin = (selector: string, p?: Point) => {
        if (!p) return;
        const { x, y } = project(p);
        overlay
          .querySelector(selector)
          ?.setAttribute('transform', 'translate(' + x + ' ' + y + ')');
      };
      pin('.customer-pin', delivery?.points.at(-1) ?? side.customer);
      pin('.store-pin', side.store);
      pin('.start-pin', start);
      const first = track('pickup', pickup, project),
        last = track('delivery', delivery, project);
      draw = () => {
        if (!scooter || !last) return;
        const t = progress.fraction;
        const a = first?.(Math.min(1, t / 0.35));
        const b = last(first ? Math.max(0, (t - 0.42) / 0.58) : t);
        const pos = a && t < 0.42 ? a : b;
        store?.classList.toggle('pulsing', !!a && t >= 0.35 && t < 0.42);
        scooter.setAttribute(
          'transform',
          'translate(' + pos.x + ' ' + pos.y + ')',
        );
      };
      draw();
    }
    function fit() {
      if (disposed || !host.clientWidth) return;
      if (map) {
        map.resize();
        map.fitBounds(
          [
            [west, south],
            [east, north],
          ],
          {
            duration: 0,
            padding: Math.min(58, host.clientWidth / 5),
            maxZoom: 16,
          },
        );
        render((p) => map!.project(p));
      } else {
        const w = host.clientWidth,
          h = host.clientHeight;
        const scale = Math.min(
          (w - 100) / Math.max(east - west, 0.0001),
          (h - 100) / Math.max(north - south, 0.0001),
        );
        render(([x, y]) => ({
          x: w / 2 + (x - (west + east) / 2) * scale,
          y: h / 2 - (y - (north + south) / 2) * scale,
        }));
      }
    }
    fit();
    progress.listeners.add(tick);
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    void import('maplibre-gl')
      .then((gl) => {
        if (disposed) return;
        map = new gl.Map({
          container: host,
          interactive: false,
          attributionControl: { compact: false },
          style: {
            version: 8,
            sources: {
              streets: {
                type: 'raster',
                tileSize: 256,
                tiles: [
                  mapKey
                    ? 'https://api.tomtom.com/map/1/tile/basic/night/{z}/{x}/{y}.png?view=IN&key=' +
                      encodeURIComponent(mapKey)
                    : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                ],
                attribution: mapKey
                  ? '© TomTom'
                  : '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
              },
            },
            layers: [
              {
                id: 'streets',
                type: 'raster',
                source: 'streets',
                paint: { 'raster-opacity': mapKey ? 1 : 0.65 },
              },
            ],
          },
        });
        // A metadata event or a completed request (including a 404) does
        // not prove that a raster tile rendered. Wait for the source to
        // settle before declaring an outage, and recover on a late success.
        let loaded = false;
        let failed = false;
        map.on('sourcedata', ({ sourceId, tile }) => {
          if (disposed || sourceId !== 'streets' || !tile || tile.aborted)
            return;
          if (tile.state === 'loaded') {
            loaded = true;
            setDegraded(false);
          } else if (tile.state === 'errored') failed = true;
        });
        map.on('error', (event) => {
          const { tile, sourceId } = event as {
            tile?: { state?: string; aborted?: boolean };
            sourceId?: string;
          };
          if (
            sourceId === 'streets' &&
            tile?.state === 'errored' &&
            !tile.aborted &&
            !(event.error instanceof Error && event.error.name === 'AbortError')
          )
            failed = true;
        });
        map.on('idle', () => {
          if (!disposed && failed && !loaded) setDegraded(true);
        });
        fit();
      })
      .catch(() => {
        if (!disposed) {
          map?.remove();
          map = undefined;
          setDegraded(true);
          fit();
        }
      });
    return () => {
      disposed = true;
      observer.disconnect();
      progress.listeners.delete(tick);
      map?.remove();
    };
  }, [replay, progress, side, start, pickup, delivery]);
  const color = '#22d3ee';
  const line = (name: string, leg: Leg | undefined, stroke: string) => {
    if (!leg) return;
    const direct = leg.source === 'Offline direct estimate';
    return (
      <g fill="none" strokeLinejoin="round">
        <path
          className={name}
          stroke={stroke}
          strokeWidth="5"
          strokeDasharray={
            direct || reference || name === 'pickup' ? '8 6' : undefined
          }
        />
        {!direct && !reference && (
          <path
            className={name + '-trail'}
            pathLength="1"
            strokeDasharray="1"
            strokeDashoffset="1"
            stroke="#fff"
            strokeWidth="2"
          />
        )}
      </g>
    );
  };
  return (
    <div className="route-frame">
      <div className="route-map" ref={container} />
      <svg
        ref={svg}
        role="img"
        aria-label="Order route with customer and available store and rider positions"
      >
        {line('delivery', delivery, reference ? '#ff5269' : color)}
        {line('pickup', pickup, '#ffbf42')}
        {start && (
          <g className="start-pin">
            <circle r="7" fill="#91daff" />
            <text y="24">Rider</text>
          </g>
        )}
        {side.store && (
          <g className="store-pin">
            <circle r="8" fill="#a855f7" />
            <text y="-16">{reference ? 'Nearest' : 'Store'}</text>
          </g>
        )}
        <g className="customer-pin">
          <circle r="8" fill="#f43f5e" />
          <text y="-17">Customer</text>
        </g>
        {delivery && !reference && (
          <g className="moving-rider">
            <circle r="17" fill="#101729" />
            <text y="7" fontSize="21">
              🛵
            </text>
          </g>
        )}
      </svg>
      {degraded && <small>Street tiles unavailable · Route overlay</small>}
    </div>
  );
}
