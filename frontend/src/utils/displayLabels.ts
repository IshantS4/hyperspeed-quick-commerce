// Presentation aliases for demo inventory. Only the original codes go over the wire.
const groceries = [
  'Toned Milk 500ml',
  'Multigrain Loaf 400g',
  'Farm Eggs (6pc)',
  'Malai Paneer 200g',
  'Greek Yogurt 400g',
  'Robusta Bananas (6pc)',
  'Basmati Rice 1kg',
  'Cold Brew Coffee',
  'Filter Coffee Powder',
  'Fresh Tomatoes 500g',
  'Red Onions 1kg',
  'Salted Butter 100g',
  'Idli Batter 1kg',
  'Curry Leaves 50g',
  'Toor Dal 500g',
  'Ragi Flour 1kg',
  'Tender Coconut',
  'Groundnut Oil 1L',
  'Green Chillies 100g',
  'Coriander 100g',
  'Nandini Curd 500g',
  'Sona Masoori Rice 1kg',
  'Jaggery 500g',
  'Fresh Coconut',
  'Carrots 500g',
  'Cucumber 500g',
  'Lemons (4pc)',
  'Ginger 100g',
  'Garlic 100g',
  'Mint Leaves 100g',
  'Masala Chai 250g',
  'Poha 500g',
  'Ghee 200ml',
  'Oats 500g',
  'Atta 1kg',
  'Baby Spinach 200g',
  'Green Peas 500g',
  'Potatoes 1kg',
  'Cashews 200g',
  'Dark Chocolate 100g',
] as const;

export function formatSkuName(skuCode: string) {
  const code = skuCode.trim().toUpperCase();
  if (code === 'SKU-MILK-1L') return 'Fresh Milk 1L';
  if (code === 'SKU-BREAD-01') return 'Whole Wheat Bread';
  const seed = /^SKU-(?:SEED-|0)(\d{2})$/.exec(code);
  const item = seed && groceries[Number(seed[1]) - 1];
  if (item) return item;
  let hash = 0;
  for (const char of code) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return groceries[hash % groceries.length] ?? groceries[0];
}

type Label = string | null | undefined;
const technical =
  /^(?:[a-f\d]{8}-[a-f\d-]{27}|(?:DEMO|SIM|SKU)-.+|grid-\d+m-.+)$/i;
const tag = (id: string) => id.trim().slice(-4).toUpperCase();

export function formatStoreName(codeOrId?: Label, name?: Label) {
  const real = name?.trim();
  if (real && !technical.test(real))
    return real.replace(/(dark store) 1$/i, '$1');
  const code = codeOrId?.trim() || real;
  const match = /^DEMO-STORE-00([123])$/i.exec(code ?? '');
  if (match)
    return (
      ['Indiranagar', 'Koramangala', 'Jayanagar'][Number(match[1]) - 1] +
      ' Dark Store'
    );
  return code ? 'Store #' + tag(code) : '—';
}
export function formatOrderLabel(id?: Label, index?: number) {
  if (index != null) return 'Order #' + String(index + 1).padStart(2, '0');
  return id ? 'Order #' + tag(id) : '—';
}
export function formatRiderLabel(id?: Label, name?: Label) {
  const demo =
    /^(?:Demo )?Rider[ #]+(\d+)$/i.exec(name?.trim() ?? '') ??
    /^DEMO-RIDER-(\d+)$/i.exec(id ?? '');
  if (demo) return 'Rider #' + String(Number(demo[1])).padStart(2, '0');
  if (name?.trim() && !technical.test(name.trim())) return name.trim();
  return id ? 'Rider #' + tag(id) : '—';
}
export function formatZoneLabel(zoneId?: Label) {
  const zone = zoneId?.trim();
  if (!zone) return '—';
  const grid = /^grid-\d+m-(-?\d+)-(-?\d+)$/i.exec(zone);
  if (grid && (Number(grid[1]) < 0 || Number(grid[2]) < 0))
    return `Zone (${grid[1]}, ${grid[2]})`;
  if (grid) return 'Zone ' + grid[1] + '-' + grid[2];
  return technical.test(zone) ? 'Zone #' + tag(zone) : zone;
}
export function formatEngineLabel(algo?: Label) {
  const version = /^phase(\d+)-(\d+)/i.exec(algo ?? '');
  return version
    ? 'HyperSpeed Engine v' + version[1] + '.' + version[2]
    : 'HyperSpeed Engine';
}

export function formatEtaDisplay(
  eta?: Label,
  status?: Label,
  now = Date.now(),
  assignment?: { assigned_store_id?: Label; assigned_rider_id?: Label },
) {
  switch (status?.toLowerCase()) {
    case 'delivered':
    case 'completed':
      return 'Completed';
    case 'cancelled':
      return 'Cancelled';
    case 'unavailable':
      return 'ETA unavailable';
  }
  const minutes = /^(\d+(?:\.\d+)?)\s*(?:min(?:ute)?s?)?$/i.exec(
    eta?.trim() ?? '',
  );
  const remaining = minutes
    ? Number(minutes[1])
    : (Date.parse(eta ?? '') - now) / 60000;
  if (!Number.isFinite(remaining)) {
    if (
      status?.toLowerCase() === 'placed' &&
      !assignment?.assigned_store_id &&
      !assignment?.assigned_rider_id &&
      (!eta?.trim() || eta.trim().toLowerCase() === 'pending')
    )
      return 'Awaiting Dispatch';
    return 'Calculating ETA...';
  }
  if (remaining < 0) return 'Past estimate';
  return remaining === 0
    ? 'Due now'
    : 'Arriving in ' + Math.ceil(remaining) + ' min';
}

const percent = new Intl.NumberFormat('en-IN', {
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
});
export function formatMetricDelta(
  delta: number | null,
  lowerIsBetter: boolean,
): { text: string; sentiment: 'positive' | 'negative' | 'neutral' } {
  if (delta == null || !Number.isFinite(delta))
    return { text: '—', sentiment: 'neutral' };
  const rounded = percent.format(delta);
  return {
    text: rounded + '%',
    sentiment:
      rounded === '0'
        ? 'neutral'
        : delta < 0 === lowerIsBetter
          ? 'positive'
          : 'negative',
  };
}

export function formatStopTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
export function formatDecision({
  code,
  message,
  value,
}: {
  code: string;
  message: string;
  value?: number | null;
}) {
  if (code === 'ROUTING_MODE')
    return message === 'osrm'
      ? 'Road network routing'
      : message === 'local_graph'
        ? 'Local road network'
        : 'Simulated travel estimate';
  if (code === 'FULL_SKU_COVERAGE') return 'All items in stock';
  if (code === 'ROUTE_FALLBACK') return 'Kept the validated stop order';
  if (value != null) {
    const labels: Record<string, string> = {
      STORE_SEARCH_RADIUS: 'Store search · ' + value + ' m',
      RIDER_SEARCH_RADIUS: 'Rider search · ' + value + ' m',
      STORE_TRAVEL_TIME: 'Travel · ' + (value / 60).toFixed(1) + ' min',
      RIDER_PICKUP_TIME: 'Pickup · ' + (value / 60).toFixed(1) + ' min',
      STORE_LOAD_RATIO: 'Load · ' + value.toFixed(1) + '%',
      BATCH_SAVINGS: 'Estimated time saved · ' + value.toFixed(1) + ' s',
      STORE_COST: 'Store cost score · ' + value.toFixed(2),
      RIDER_COST: 'Rider cost score · ' + value.toFixed(2),
    };
    if (labels[code]) return labels[code];
  }
  return message
    .replaceAll('SKUs', 'items')
    .replaceAll('SKU', 'item')
    .replaceAll('_', ' ');
}

export function formatScenarioName(name?: Label) {
  const title = name?.trim();
  if (
    !title ||
    /\b(?:[a-f\d]{8}-[a-f\d-]{27}|(?:SKU|DEMO-STORE|grid-\d+m)-\S+|phase\d+-\d+\/dispatch-\d+)/i.test(
      title,
    )
  )
    return 'Bengaluru benchmark';
  return title.replaceAll('_', ' ');
}

export function formatSimulationStore(id: string, index: number) {
  return index < 0
    ? formatStoreName(id)
    : 'Bengaluru Dark Store ' + (index + 1);
}
