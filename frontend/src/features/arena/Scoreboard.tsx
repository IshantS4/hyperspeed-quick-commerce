import type { ReactNode } from 'react';
import { formatMetricDelta } from '../../utils/displayLabels';

export function DeltaBadge({
  value,
  lower = false,
  unit,
}: {
  value?: number | null;
  lower?: boolean;
  unit?: string;
}) {
  if (value == null || !Number.isFinite(value)) return null;
  const delta = formatMetricDelta(value, lower);
  return (
    <span className="arena-delta" data-tone={delta.sentiment}>
      {unit == null ? delta.text : delta.text.replace('%', unit)}
    </span>
  );
}
export function Metric({
  label,
  value,
  children,
}: {
  label: string;
  value: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="arena-metric">
      <span>{label}</span>
      <strong>{value}</strong>
      {children}
    </div>
  );
}
export function Policy({
  optimized,
  children,
}: {
  optimized: boolean;
  children?: ReactNode;
}) {
  return (
    <header className="arena-policy">
      <h2>{optimized ? 'HyperSpeed · Optimized' : 'Normal App · Baseline'}</h2>
      {children}
    </header>
  );
}
export function Drawer({
  labels,
  selected,
  select,
  children,
}: {
  labels: string[];
  selected: number;
  select: (n: number) => void;
  children: ReactNode;
}) {
  return (
    <section className="arena-surface arena-drawer">
      <div
        className="arena-tabs"
        role="group"
        aria-label="Inspect battle results"
      >
        {labels.map((label, index) => (
          <button
            key={label}
            aria-pressed={selected === index}
            onClick={() => select(index)}
          >
            {label}
          </button>
        ))}
      </div>
      {children}
    </section>
  );
}
export const minutes = (value: number | null | undefined) =>
  value == null
    ? '—'
    : value.toLocaleString('en-IN', { maximumFractionDigits: 2 }) + ' min';
