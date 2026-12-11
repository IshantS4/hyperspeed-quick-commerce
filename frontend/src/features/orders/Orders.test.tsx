import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Orders, OrdersTable } from './Orders';
import type { components } from '../../types/api';

const order: components['schemas']['Order'] = {
  id: 'order-test',
  order_code: 'ORD-TEST',
  assigned_rider_id: 'rider-test',
  assigned_store_id: 'store-test',
  batch_id: 'batch-test',
  customer_location: { latitude: 12.9, longitude: 77.5 },
  delivered_at: null,
  delivery_address_label: 'Test zone',
  eta_seconds: null,
  eta_status: 'pending',
  is_simulated: true,
  items: [{ sku_id: 'SKU-TEST', quantity: 2 }],
  placed_at: '2026-12-10T10:00:00Z',
  predicted_eta_at: null,
  priority: 'normal',
  route_plan_id: 'route-test',
  sla_deadline_at: '2026-12-10T10:08:00Z',
  status: 'ready_for_dispatch',
};

describe('Orders', () => {
  afterEach(() => vi.useRealTimers());

  it('renders API records, dispatch links, pending ETA and a countdown from the SLA deadline', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T10:02:58Z'));
    const markup = renderToStaticMarkup(
      <MemoryRouter>
        <OrdersTable orders={[order]} />
      </MemoryRouter>,
    );
    expect(markup).toContain('ORD-TEST');
    expect(markup).toContain('Test zone');
    expect(markup).toContain('data-status="ready_for_dispatch"');
    expect(markup).toContain('data-status="pending"');
    expect(markup).toContain('href="/stores/store-test"');
    expect(markup).toContain('href="/riders/rider-test"');
    expect(markup).toContain('href="/live-map?order_id=order-test"');
    expect(markup).toContain('>5:02</time>');
  });

  it('uses the run clock and retains the run ID in simulation order links', () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter>
        <OrdersTable
          orders={[order, { ...order, id: 'delivered-test', status: 'delivered' }]}
          runId="run-test"
          simulationTime="2026-12-10T10:04:30Z"
        />
      </MemoryRouter>,
    );
    expect(markup).toContain('>3:30</time>');
    expect(markup).toContain('data-status="delivered"');
    expect(markup).toContain('href="/orders?order_id=order-test&amp;run_id=run-test"');
  });

  it('renders backend filter values and the order creation action while loading', () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter>
        <Orders orderId={null} />
      </MemoryRouter>,
    );
    expect(markup).toContain('value="at_risk"');
    expect(markup).toContain('value="breached"');
    expect(markup).toContain('Place Test Order');
    expect(markup).toContain('Loading orders');
  });
});
