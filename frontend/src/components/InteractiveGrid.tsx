import { useEffect, useRef, useState, type ComponentProps } from 'react';

export interface InteractiveGridProps extends ComponentProps<'svg'> {
  cellSize?: number;
}

export function InteractiveGrid({
  cellSize = 40,
  className,
  ...props
}: InteractiveGridProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ columns: 0, rows: 0 });
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const element = svgRef.current;
    if (!element) return;
    const svg: SVGSVGElement = element;
    const parent = svg.parentElement;
    if (!parent) return;

    const resizeObserver = new ResizeObserver(() => {
      const bounds = svg.getBoundingClientRect();
      const columns = Math.ceil(bounds.width / cellSize);
      const rows = Math.ceil(bounds.height / cellSize);
      setSize((current) =>
        current.columns === columns && current.rows === rows
          ? current
          : { columns, rows },
      );
    });
    resizeObserver.observe(svg);

    function onPointerMove(event: PointerEvent) {
      const bounds = svg.getBoundingClientRect();
      const column = Math.floor((event.clientX - bounds.left) / cellSize);
      const row = Math.floor((event.clientY - bounds.top) / cellSize);
      const columns = Math.ceil(bounds.width / cellSize);
      const rows = Math.ceil(bounds.height / cellSize);
      const inside =
        column >= 0 && row >= 0 && column < columns && row < rows;

      if (!inside) {
        setActive(null);
        svg.style.removeProperty('--grid-pointer-x');
        svg.style.removeProperty('--grid-pointer-y');
        return;
      }

      svg.style.setProperty(
        '--grid-pointer-x',
        `${event.clientX - bounds.left}px`,
      );
      svg.style.setProperty(
        '--grid-pointer-y',
        `${event.clientY - bounds.top}px`,
      );
      const nextActive = row * columns + column;
      setActive(
        (current) => (current === nextActive ? current : nextActive),
      );
    }
    function onPointerLeave() {
      setActive(null);
      svg.style.removeProperty('--grid-pointer-x');
      svg.style.removeProperty('--grid-pointer-y');
    }

    parent.addEventListener('pointermove', onPointerMove);
    parent.addEventListener('pointerleave', onPointerLeave);
    return () => {
      resizeObserver.disconnect();
      parent.removeEventListener('pointermove', onPointerMove);
      parent.removeEventListener('pointerleave', onPointerLeave);
    };
  }, [cellSize]);

  const cells = Array.from({ length: size.columns * size.rows }, (_, index) => ({
    index,
    x: (index % size.columns) * cellSize,
    y: Math.floor(index / size.columns) * cellSize,
  }));

  return (
    <>
      <svg
        ref={svgRef}
        aria-hidden="true"
        data-slot="interactive-grid"
        className={className}
        {...props}
      >
        {cells.map(({ index, x, y }) => (
          <rect
            key={index}
            x={x}
            y={y}
            width={cellSize}
            height={cellSize}
            className="grid-cell"
          />
        ))}
      </svg>
      <svg
        aria-hidden="true"
        data-slot="interactive-grid-trail"
        className="interactive-grid-trail"
      >
        {cells.map(({ index, x, y }) => (
          <rect
            key={index}
            x={x}
            y={y}
            width={cellSize}
            height={cellSize}
            className={
              index === active ? 'grid-cell grid-cell-active' : 'grid-cell'
            }
          />
        ))}
      </svg>
    </>
  );
}
