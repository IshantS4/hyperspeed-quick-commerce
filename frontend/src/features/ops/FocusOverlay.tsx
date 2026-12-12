import { useEffect, useRef, useState } from 'react';
import type { Map as MapLibre } from 'maplibre-gl';
import {
  formatSimulationStore,
  formatStoreName,
} from '../../utils/displayLabels';
import { point, type Point } from '../../utils/roadRouting';
import { markerIcons } from '../live-map/markerIcons';
import type { MapSelection } from '../live-map/MapCanvas';
import type { Focus } from './towerOrders';
import type { Operations } from './towerSources';

const coordinates = (p: { x: number; y: number }) => p.x + ',' + p.y;
const translate = (p: { x: number; y: number }) =>
  'translate(' + coordinates(p) + ')';

export function FocusOverlay({
  map,
  data,
  focus,
  overview,
  baseline,
  routes,
  grid,
  select,
}: {
  map?: MapLibre;
  data: Operations;
  focus?: Focus;
  overview: number;
  baseline: boolean;
  routes: boolean;
  grid: boolean;
  select: (value: MapSelection) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [[width, height], setSize] = useState<[number, number]>([640, 420]);
  const [replay, setReplay] = useState(0);
  const [, redraw] = useState(0);
  const [arrived, setArrived] = useState(false);
  const pickup = useRef<SVGPathElement>(null),
    delivery = useRef<SVGPathElement>(null),
    rider = useRef<SVGGElement>(null);
  const storePoints = data.stores.map((s) => point(s.location));
  const routePoints = focus
    ? [
        focus.customer,
        ...(focus.store ? [focus.store] : []),
        ...(focus.start ? [focus.start] : []),
        ...(focus.pickup?.points ?? []),
        ...(focus.delivery?.points ?? []),
      ]
    : [];
  const bounds =
    overview && storePoints.length
      ? storePoints
      : routePoints.length
        ? routePoints
        : storePoints;
  const x = bounds.map((p) => p[0]),
    y = bounds.map((p) => p[1]);
  const west = Math.min(...x),
    east = Math.max(...x),
    north = Math.max(...y),
    south = Math.min(...y);
  useEffect(() => {
    const refresh = () => redraw((n) => n + 1);
    map?.on('move', refresh);
    return () => {
      map?.off('move', refresh);
    };
  }, [map]);
  useEffect(() => {
    if (!map || !Number.isFinite(west)) return;
    map.fitBounds(
      [
        [west, south],
        [east, north],
      ],
      {
        maxZoom: 16,
        padding: Math.min(80, map.getContainer().clientWidth / 5),
        duration: 450,
      },
    );
  }, [
    map,
    west,
    east,
    south,
    north,
    overview,
    focus?.key,
    replay,
    width,
    height,
  ]);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize([entry.contentRect.width, entry.contentRect.height]);
    });
    observer.observe(svg.current!);
    return () => observer.disconnect();
  }, []);

  function project(p: Point) {
    if (map) return map.project(p);
    const scale = Math.min(
      (width - 128) / Math.max(0.0001, east - west),
      (height - 150) / Math.max(0.0001, north - south),
    );
    return {
      x: width / 2 + (p[0] - (west + east) / 2) * scale,
      y: height / 2 - (p[1] - (north + south) / 2) * scale,
    };
  }
  const path = (points: Point[]) =>
    'M' + points.map((p) => coordinates(project(p))).join(' L');
  const animated = routes && !!focus?.delivery;
  useEffect(() => {
    const icon = rider.current,
      last = delivery.current,
      first = pickup.current;
    if (!icon || !last || !animated) return;
    let frame = 0;
    const start = performance.now();
    setArrived(false);
    const draw = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - start) / 11000));
      const segment = first && t < 0.4 ? first : last;
      const ratio =
        segment === first ? Math.min(1, t / 0.35) : first ? (t - 0.4) / 0.6 : t;
      icon.setAttribute(
        'transform',
        translate(segment.getPointAtLength(segment.getTotalLength() * ratio)),
      );
      if (t < 1) frame = requestAnimationFrame(draw);
      else setArrived(true);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [animated, focus?.key, replay, map]);
  const color = baseline ? '#ff667d' : '#29f1b4';
  const tap = (kind: MapSelection['kind'], id?: string) => () => {
    if (id) select({ kind, id });
  };
  return (
    <>
      <svg
        className="ops-overlay"
        ref={svg}
        aria-label="Selected order and store locations"
      >
        {!map &&
          grid &&
          data.geo_grid_cells.map((cell) => {
            const sw = project(point(cell.southwest)),
              ne = project(point(cell.northeast));
            return (
              <rect
                key={cell.cell_id}
                x={sw.x}
                y={ne.y}
                width={Math.max(0, ne.x - sw.x)}
                height={Math.max(0, sw.y - ne.y)}
                stroke="#bd8cff"
                fill="#ac70ff33"
              />
            );
          })}
        {!map &&
          data.riders.map((r) => (
            <circle
              key={r.id}
              transform={translate(project(point(r.current_location)))}
              r="5"
              fill="#79d2fe"
            />
          ))}
        {routes && focus && (
          <g fill="none" strokeWidth="5" strokeLinejoin="round">
            {focus.diagnostic && focus.store && (
              <path
                d={path([focus.store, focus.customer])}
                strokeDasharray="5 6"
                stroke="#fb526b"
                strokeWidth="3"
              />
            )}
            {focus.pickup && (
              <path
                ref={pickup}
                d={path(focus.pickup.points)}
                strokeDasharray="8 6"
                stroke="#ffbe45"
              />
            )}
            {focus.delivery && (
              <path
                ref={delivery}
                d={path(focus.delivery.points)}
                stroke={color}
                strokeDasharray={
                  focus.delivery.source === 'Offline direct estimate'
                    ? '8 6'
                    : undefined
                }
                style={{ filter: 'drop-shadow(0 0 5px ' + color + ')' }}
              />
            )}
          </g>
        )}
        {data.stores.map((s) => {
          const selected = s.id === focus?.storeId;
          const match = /^Bengaluru Dark Store (\d+)$/.exec(s.name);
          const name = match
            ? formatSimulationStore(s.id, Number(match[1]) - 1)
            : formatStoreName(s.store_code, s.name);
          return (
            <g
              key={s.id}
              transform={translate(project(point(s.location)))}
              className="ops-pin"
              onClick={tap('store', s.id)}
            >
              <title>{name}</title>
              <circle
                r={selected ? 17 : 11}
                fill="#152237"
                stroke={selected ? '#ffcb54' : '#d6dded'}
                strokeWidth={selected ? 4 : 2}
              />
              <image
                href={markerIcons.store}
                x="-13"
                y="-13"
                width="26"
                height="26"
              />
              <text y="-24">
                {name
                  .replace('Bengaluru Dark Store ', 'Store ')
                  .replace(' Dark Store', '')}
              </text>
            </g>
          );
        })}
        {focus && (
          <g
            className="ops-pin"
            transform={translate(project(focus.customer))}
            onClick={tap('order', data.orders[0]?.id)}
          >
            <image
              href={markerIcons.order}
              width="38"
              height="38"
              x="-19"
              y="-38"
            />
            <text y="19">Customer</text>
          </g>
        )}
        {focus && !focus.diagnostic && (focus.start || animated) && (
          <g
            transform={
              animated
                ? arrived
                  ? translate(project(focus.customer))
                  : undefined
                : translate(project(focus.start!))
            }
            ref={rider}
            className="ops-pin"
            onClick={tap(
              'rider',
              data.orders[0]?.assigned_rider_id ?? undefined,
            )}
          >
            <circle r="17" fill="#121c30" stroke="#72deff" strokeWidth="2" />
            <image
              href={markerIcons.rider}
              x="-16"
              y="-16"
              width="32"
              height="32"
            />
          </g>
        )}
      </svg>
      {animated && (
        <button className="ops-replay" onClick={() => setReplay((n) => n + 1)}>
          ↻ Replay Route
        </button>
      )}
    </>
  );
}
