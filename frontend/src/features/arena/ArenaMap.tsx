import { useEffect, useMemo, useRef } from 'react';
import type { components } from '../../types/api';
import { markerIcons } from '../live-map/markerIcons';
import './arena-replay.css';

type Coordinate = components['schemas']['Coordinate'];
type Replay = components['schemas']['ArenaReplay'];
type Frame = components['schemas']['ArenaFrame'];
type Leg = components['schemas']['ArenaRoadLeg'];
type Point = [number, number];

const longitudeScale = Math.cos((13 * Math.PI) / 180);

function project(location: Coordinate): Point {
  return [location.longitude * longitudeScale, -location.latitude];
}

function roadPosition(path: Point[], progress: number): Point {
  const distances = path
    .slice(1)
    .map(([x, y], i) => Math.hypot(x - path[i]![0], y - path[i]![1]));
  let remaining =
    distances.reduce((total, distance) => total + distance, 0) * progress;
  for (const [index, distance] of distances.entries()) {
    if (distance && remaining < distance) {
      const [x, y] = path[index]!;
      const [nextX, nextY] = path[index + 1]!;
      return [
        x + ((nextX - x) * remaining) / distance,
        y + ((nextY - y) * remaining) / distance,
      ];
    }
    remaining -= distance;
  }
  return path.at(-1)!;
}

export function ArenaMap({
  replay,
  policy,
  elapsed,
  frame,
}: {
  replay: Replay;
  policy: 'baseline' | 'hyperspeed';
  elapsed: number;
  frame: Frame;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const icons = useRef<
    Partial<Record<keyof typeof markerIcons, HTMLImageElement>>
  >({});
  const draw = useRef<() => void>(() => undefined);
  const roadMap = useMemo(() => {
    const roads = replay.roads.map(([from, to]) => [
      project(from),
      project(to),
    ]);
    const bounds = roads.flat();
    const x = bounds.map((point) => point[0]);
    const y = bounds.map((point) => point[1]);
    return {
      roads,
      left: Math.min(...x),
      right: Math.max(...x),
      top: Math.min(...y),
      bottom: Math.max(...y),
    };
  }, [replay]);
  const journeys = useMemo(() => {
    const result = new Map<string, Leg[]>();
    replay[policy].legs.forEach((leg) => {
      const legs = result.get(leg.rider_id) ?? [];
      legs.unshift(leg);
      result.set(leg.rider_id, legs);
    });
    return result;
  }, [policy, replay]);

  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const observer = new ResizeObserver(() => draw.current());
    observer.observe(target);
    const workspace = target.closest('.workspace');
    const theme = new MutationObserver(() => draw.current());
    if (workspace)
      theme.observe(workspace, { attributeFilter: ['data-theme'] });
    const images = Object.entries(markerIcons).map(([kind, url]) => {
      const icon = new Image();
      icon.onload = () => {
        icons.current[kind as keyof typeof markerIcons] = icon;
        draw.current();
      };
      icon.src = url;
      return icon;
    });
    return () => {
      observer.disconnect();
      theme.disconnect();
      images.forEach((icon) => {
        icon.onload = null;
      });
    };
  }, []);

  useEffect(() => {
    draw.current = () => {
      const target = canvas.current;
      const ctx = target?.getContext('2d');
      if (!target || !ctx) return;
      const { width, height } = target.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      const backingWidth = Math.round(width * ratio);
      const backingHeight = Math.round(height * ratio);
      if (target.width !== backingWidth || target.height !== backingHeight) {
        target.width = backingWidth;
        target.height = backingHeight;
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const dark =
        target.closest<HTMLElement>('.workspace')?.dataset.theme === 'dark';
      const roadWidth = roadMap.right - roadMap.left;
      const roadHeight = roadMap.bottom - roadMap.top;
      const scale = Math.min(
        (width - 32) / roadWidth,
        (height - 32) / roadHeight,
      );
      const offsetX = (width - roadWidth * scale) / 2;
      const offsetY = (height - roadHeight * scale) / 2;
      const screen = ([x, y]: Point): Point => [
        offsetX + (x - roadMap.left) * scale,
        offsetY + (y - roadMap.top) * scale,
      ];
      const trace = (points: Point[]) => {
        if (!points.length) return;
        ctx.moveTo(...screen(points[0]!));
        points.slice(1).forEach((point) => ctx.lineTo(...screen(point)));
      };
      const marker = (
        kind: keyof typeof markerIcons,
        [x, y]: Point,
        size: number,
        color: string,
      ) => {
        const icon = icons.current[kind];
        if (icon) {
          ctx.drawImage(icon, x - size / 2, y - size / 2, size, size);
        } else {
          ctx.beginPath();
          ctx.arc(x, y, size / 4, 0, 2 * Math.PI);
          ctx.fillStyle = color;
          ctx.fill();
        }
      };
      ctx.lineWidth = 1;
      ctx.strokeStyle = dark ? '#2c453f' : '#cad8d0';
      ctx.beginPath();
      roadMap.roads.forEach(trace);
      ctx.stroke();

      const riders = replay.riders.map((rider) => {
        const leg = journeys
          .get(rider.id)
          ?.find((item) => item.starts_at_seconds <= elapsed);
        const active = leg !== undefined && leg.ends_at_seconds > elapsed;
        const path = leg?.geometry.map(project);
        const progress =
          leg && active
            ? (elapsed - leg.starts_at_seconds) /
              (leg.ends_at_seconds - leg.starts_at_seconds)
            : 1;
        return {
          active,
          shared: leg?.shared_trip,
          path,
          position: screen(
            path?.length
              ? roadPosition(path, progress)
              : project(rider.location),
          ),
          unavailable: frame.unavailable_rider_ids.includes(rider.id),
        };
      });
      riders.forEach(({ active, shared, path }) => {
        if (!active || !path) return;
        ctx.beginPath();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = shared ? 3.5 : 2;
        ctx.strokeStyle = shared
          ? dark
            ? '#79e3ae'
            : '#138459'
          : dark
            ? '#afa4ec'
            : '#7268ae';
        trace(path);
        ctx.stroke();
      });
      const activeOrders = new Set(frame.active_order_ids);
      replay.orders.forEach((order) => {
        if (activeOrders.has(order.id))
          marker('order', screen(project(order.location)), 19, '#a45393');
      });
      replay.stores.forEach((store, index) => {
        const [x, y] = screen(project(store.location));
        if (frame.stockout_store_ids.includes(store.id)) {
          ctx.beginPath();
          ctx.arc(x, y, 14, 0, 2 * Math.PI);
          ctx.lineWidth = 2;
          ctx.strokeStyle = dark ? '#ffbb6f' : '#bf6016';
          ctx.stroke();
        }
        marker('store', [x, y], 24, '#ba6b38');
        ctx.font = '600 10px system-ui';
        ctx.textAlign = 'center';
        ctx.fillStyle = dark ? '#e1eee7' : '#25423b';
        ctx.fillText(`Store ${index + 1}`, x, y + 21);
      });
      riders.forEach(({ unavailable, position }) => {
        ctx.globalAlpha = unavailable ? 0.4 : 1;
        marker('rider', position, 27, '#537ab8');
      });
      ctx.globalAlpha = 1;
    };
    draw.current();
  }, [elapsed, frame, journeys, replay, roadMap]);

  return (
    <canvas
      ref={canvas}
      className="arena-map-canvas"
      role="img"
      aria-label={`${policy === 'hyperspeed' ? 'HyperSpeed' : 'Baseline'} simulated road map`}
    />
  );
}
