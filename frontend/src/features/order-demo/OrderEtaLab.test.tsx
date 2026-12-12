import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { sla } from '../ops/OperationsTower';
import { stockOptions } from './OrderEtaLab';
import { PairedOrderCompareCard } from './PairedOrderCompareCard';
import type { InstantOutcome } from '../../api/pairedArenaApi';
describe('customer and dispatch displays', () => {
  it('keeps exact SKUs and excludes reservations from each store before adding quantities', () => {
    const row = (
      sku_id: string,
      available_quantity: number,
      reserved_quantity: number,
    ) => ({ sku_id, available_quantity, reserved_quantity });
    expect(
      stockOptions([
        row('SKU-BREAD-01', 2, 2),
        row('SKU-MILK-1L', 5, 3),
        row('SKU-MILK-1L', 2, 1),
      ]),
    ).toEqual([
      ['SKU-MILK-1L', 3],
      ['SKU-BREAD-01', 0],
    ]);
  });
  it('uses actual deadline offsets and flags overdue orders', () => {
    const deadline = '2026-12-12T12:00:00Z';
    const end = Date.parse(deadline);
    expect(sla(deadline, end - 301000).tone).toBe('safe');
    expect(sla(deadline, end - 120000).tone).toBe('soon');
    expect(sla(deadline, end + 1000)).toEqual({
      tone: 'late',
      label: 'SLA Expired',
    });
  });
  it('distinguishes a changed store from an unassigned order without showing raw IDs', () => {
    const baseline: InstantOutcome = {
      orderId: 'private-order-aaaa',
      assignedStore: { id: 'a', name: 'Store A' },
      riderId: 'private-rider-cccc',
      status: 'assigned',
      batchId: null,
      batchSize: 1,
      etaMinutes: 9,
      decision_reasons: [],
      rejection_reasons: [],
    };
    const card = (assignedStore: InstantOutcome['assignedStore']) =>
      renderToStaticMarkup(
        <PairedOrderCompareCard
          baseline={baseline}
          optimized={{
            ...baseline,
            orderId: 'private-order-bbbb',
            assignedStore,
          }}
        />,
      );
    expect(card(null)).not.toContain('Store Transferred');
    const html = card({ id: 'b', name: 'Store B' });
    expect(html).toContain('Store Transferred');
    expect(html).toContain('Arriving in 9 min');
    expect(html).not.toContain('private-');
  });
});
