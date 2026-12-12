type Counts = {
  delivered_order_count: number;
  undelivered_order_count: number;
};

export function totalGenerated(metrics: Counts) {
  return metrics.delivered_order_count + metrics.undelivered_order_count;
}

const explanation =
  'Delivered plus undelivered in this run. The daily target scales with the simulation window. Demand surges add orders based on duration, demand and area. Rain changes travel time only.';

export function GeneratedTotal({
  metrics,
  daily,
  duration,
}: {
  metrics: Counts;
  daily?: number;
  duration?: number;
}) {
  return (
    <span
      className="generated-total"
      title={explanation}
      tabIndex={0}
      aria-description={explanation}
    >
      Total generated: {totalGenerated(metrics).toLocaleString('en-IN')}
      {daily != null && (
        <>
          {' '}
          · {daily.toLocaleString('en-IN')} base
          {duration === 86400 ? ' target' : '/day'}
        </>
      )}{' '}
      ⓘ
    </span>
  );
}
