import { describe, it, expect } from 'vitest';
import { shiftLabel, breakLabel } from './NetworkInspector';
import {
  formatRiderLabel,
  formatScenarioName,
} from '../../utils/displayLabels';
describe('network and audit labels', () => {
  it('uses seeded rider numbers and removes technical scenario names', () => {
    expect(formatRiderLabel('id', 'Demo Rider 01')).toBe('Rider #01');
    expect(formatScenarioName('Test DEMO-STORE-001')).toBe(
      'Bengaluru benchmark',
    );
    expect(formatScenarioName('Peak_hour')).toBe('Peak hour');
  });
  it('does not infer shift expiry from break time or missing limits', () => {
    const start = '2026-12-12T00:00:00Z';
    const now = Date.parse(start) + 3600000;
    const rider = { status: 'available', on_shift_since: start } as const;
    expect(shiftLabel(rider, now)).toBe('Started 1h 0m ago');
    expect(shiftLabel(rider, now, 3600)).toBe('Expired*');
    expect(breakLabel(start, now)).toBe('Break overdue');
    expect(breakLabel(null, now)).toBe('Not scheduled');
    expect(breakLabel(new Date(now + 60001).toISOString(), now)).toBe(
      'In 2 min',
    );
  });
});
