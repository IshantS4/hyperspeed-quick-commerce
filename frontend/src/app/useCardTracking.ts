import { useCallback, useEffect, useRef, type PointerEvent } from 'react';

const cards =
  '.panel, .overview-metric, .overview-chart-card, .overview-status-card, [data-cursor-card]';

export function useCardTracking(section: string) {
  const active = useRef<HTMLElement | null>(null);
  const frame = useRef(0);

  const clear = useCallback(() => {
    cancelAnimationFrame(frame.current);
    active.current?.removeAttribute('data-pointer-active');
    active.current = null;
  }, []);

  useEffect(() => clear, [clear, section]);

  function track(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== 'mouse' || !(event.target instanceof Element))
      return;
    const card = event.target.closest<HTMLElement>(cards);
    if (
      !card ||
      !event.currentTarget.contains(card) ||
      event.target.closest('dialog, .maplibregl-canvas-container')
    ) {
      clear();
      return;
    }
    if (card !== active.current) clear();
    active.current = card;
    cancelAnimationFrame(frame.current);
    const { clientX, clientY } = event;
    frame.current = requestAnimationFrame(() => {
      const bounds = card.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const x = Math.max(
        0,
        Math.min(1, (clientX - bounds.left) / bounds.width),
      );
      const y = Math.max(
        0,
        Math.min(1, (clientY - bounds.top) / bounds.height),
      );
      card.style.setProperty('--pointer-x', `${x * 100}%`);
      card.style.setProperty('--pointer-y', `${y * 100}%`);
      card.style.setProperty('--pointer-shift-x', `${(x - 0.5) * 6}px`);
      card.style.setProperty('--pointer-shift-y', `${(y - 0.5) * 5 - 2}px`);
      card.setAttribute('data-pointer-active', '');
    });
  }

  return {
    onPointerMove: track,
    onPointerLeave: clear,
    onPointerCancel: clear,
  };
}
