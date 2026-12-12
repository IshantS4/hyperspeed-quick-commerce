import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Orders, OrdersTable } from './Orders';
import { OrderCard } from './OrderCard';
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
          skuNames={{ 'SKU-TEST': 'Whole Milk (500 mL)' }}
          riderNames={{ 'rider-test': 'Arjun Rao' }}
        />
      </MemoryRouter>,
    );
    expect(markup).toContain('>3:30</time>');
    expect(markup).toContain('data-status="delivered"');
    expect(markup).toContain('href="/orders?order_id=order-test&amp;run_id=run-test"');
    expect(markup).toContain('2 × Whole Milk (500 mL)');
    expect(markup).toContain('Arjun Rao');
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

  it('renders the order card with the rider marker, product quantities and current delivery step', () => {
    const markup = renderToStaticMarkup(
      <OrderCard
        order={{ ...order, status: 'out_for_delivery' }}
        riderName="Arjun Rao"
        skuNames={{ 'SKU-TEST': 'Whole Milk (500 mL)' }}
        onClose={() => {}}
      />,
    );
    expect(markup).toContain('icons/rider.png');
    expect(markup).toContain('Whole Milk (500 mL)');
    expect(markup).toContain('× 2');
    expect(markup).toContain('Arjun Rao');
    expect(markup).toContain('Dark store');
    expect(markup).toContain('aria-current="step">Out for delivery');
  });
});
