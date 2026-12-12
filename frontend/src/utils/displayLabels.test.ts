import { describe, it, expect } from 'vitest';
import {
  formatSkuName,
  formatOrderLabel,
  formatStoreName,
  formatRiderLabel,
  formatZoneLabel,
  formatEngineLabel,
  formatMetricDelta,
  formatEtaDisplay,
} from './displayLabels';

describe('display labels', () => {
  it('uses stable grocery aliases for catalog and custom codes', () => {
    expect(formatSkuName('SKU-MILK-1L')).toBe('Fresh Milk 1L');
    expect(formatSkuName('SKU-BREAD-01')).toBe('Whole Wheat Bread');
    const labels = Array.from({ length: 40 }, (_, i) =>
      formatSkuName('SKU-SEED-' + String(i + 1).padStart(2, '0')),
    );
    expect(
      new Set([
        ...labels,
        formatSkuName('SKU-MILK-1L'),
        formatSkuName('SKU-BREAD-01'),
      ]).size,
    ).toBe(42);
    expect(formatZoneLabel('grid-500m--2--3')).toBe('Zone (-2, -3)');
    expect(formatEtaDisplay(null, 'placed')).toBe('Awaiting Dispatch');
    expect(labels).toContain(formatSkuName('custom'));
    expect(formatSkuName('custom')).toBe(formatSkuName('CUSTOM'));
  });
  it('prefers real names and uses short, deterministic fallbacks', () => {
    expect(formatStoreName('DEMO-STORE-001')).toBe('Indiranagar Dark Store');
    expect(formatStoreName('DEMO-STORE-002', 'Market Dark Store 1')).toBe(
      'Market Dark Store',
    );
    expect(formatOrderLabel(null, 0)).toBe('Order #01');
    expect(formatOrderLabel('SIM-8a947d9b')).toBe('Order #7D9B');
    expect(formatRiderLabel('demo-7457')).toBe('Rider #7457');
    expect(formatRiderLabel('demo-7457', 'Asha')).toBe('Asha');
    expect(formatZoneLabel('grid-500m-2-4')).toBe('Zone 2-4');
    expect(formatEngineLabel('phase4-2/dispatch-1')).toBe(
      'HyperSpeed Engine v4.2',
    );
  });
  it('uses the supplied clock and respects terminal order states', () => {
    expect(
      formatEtaDisplay(
        '2026-12-12T06:09:00Z',
        null,
        Date.parse('2026-12-12T06:00:00Z'),
      ),
    ).toBe('Arriving in 9 min');
    expect(formatEtaDisplay('Pending')).toBe('Calculating ETA...');
    expect(formatEtaDisplay(null, 'delivered')).toBe('Completed');
  });
  it('handles metric direction, missing values and rounding', () => {
    expect(formatMetricDelta(-13.78, true)).toEqual({
      text: '-13.8%',
      sentiment: 'positive',
    });
    expect(formatMetricDelta(14.22, true)).toEqual({
      text: '+14.2%',
      sentiment: 'negative',
    });
    expect(formatMetricDelta(14.22, false).sentiment).toBe('positive');
    expect(formatMetricDelta(0, false).sentiment).toBe('neutral');
    expect(formatMetricDelta(null, true)).toEqual({
      text: '—',
      sentiment: 'neutral',
    });
  });
});

it('distinguishes dispatch from ETA calculation and preserves signed grid coordinates', () => {
  expect(formatEtaDisplay(null, 'placed')).toBe('Awaiting Dispatch');
  expect(formatEtaDisplay('Pending', 'placed')).toBe('Awaiting Dispatch');
  expect(
    formatEtaDisplay(null, 'placed', 0, { assigned_store_id: 'store' }),
  ).toBe('Calculating ETA...');
  expect(formatEtaDisplay('3 min', 'placed')).toBe('Arriving in 3 min');
  expect(formatZoneLabel('grid-500m--2--3')).toBe('Zone (-2, -3)');
  expect(formatZoneLabel('grid-500m-2--3')).toBe('Zone (2, -3)');
  expect(formatZoneLabel('grid-500m--2-3')).toBe('Zone (-2, 3)');
});
