import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import type { components } from '../../types/api';
import {
  formatStoreName,
  formatSkuName,
  formatRiderLabel,
  formatStopTime,
  formatScenarioName,
} from '../../utils/displayLabels';
import './network.css';

type Schema = components['schemas'];
async function allPages<T>(
  get: (page: number) => Promise<{ items: T[]; total: number } | undefined>,
) {
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    const data = await get(page);
    if (!data) throw new Error('Listing unavailable');
    rows.push(...data.items);
    if (!data.items.length || rows.length >= data.total) return rows;
  }
}
const stores = (signal: AbortSignal) =>
  allPages<Schema['Store']>(
    async (page) =>
      (
        await apiClient.GET('/api/v1/stores', {
          signal,
          params: { query: { page, page_size: 100 } },
        })
      ).data,
  );
const riders = (signal: AbortSignal) =>
  allPages<Schema['Rider']>(
    async (page) =>
      (
        await apiClient.GET('/api/v1/riders', {
          signal,
          params: { query: { page, page_size: 100 } },
        })
      ).data,
  );
async function reference(signal: AbortSignal) {
  return (
    await apiClient.GET('/api/v1/simulations', {
      signal,
      params: { query: { page: 1, page_size: 1, status: 'completed' } },
    })
  ).data?.items[0]?.scenario;
}

function Stock({ id, name }: { id: string; name: string }) {
  const [search, setSearch] = useState('');
  const detail = useSnapshot(
    'stores',
    useCallback(
      async (signal: AbortSignal) =>
        (
          await apiClient.GET('/api/v1/stores/{store_id}', {
            signal,
            params: { path: { store_id: id } },
          })
        ).data,
      [id],
    ),
    15000,
  );
  const rows = detail?.data?.inventory
    .filter((item) =>
      (formatSkuName(item.sku_id) + ' ' + item.sku_id)
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(b.sku_id === 'SKU-MILK-1L') -
          Number(a.sku_id === 'SKU-MILK-1L') ||
        formatSkuName(a.sku_id).localeCompare(formatSkuName(b.sku_id)),
    );
  return (
    <section className="network-card">
      <header>
        <h2>{name} · Grocery stock</h2>
        <input
          type="search"
          aria-label="Search groceries"
          placeholder="Search by item or SKU"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </header>
      {detail?.error && (
        <p role="alert">Stock updates unavailable. Counts may be stale.</p>
      )}
      {!detail ? (
        <p>Loading inventory…</p>
      ) : !rows?.length ? (
        !detail.error && (
          <p>{search ? 'No matching items.' : 'No inventory recorded.'}</p>
        )
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Grocery item</th>
                <th>Available</th>
                <th>Reserved</th>
                <th>Ready to order</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const count = row.available_quantity - row.reserved_quantity;
                return (
                  <tr key={row.id}>
                    <td title={row.sku_id}>
                      {formatSkuName(row.sku_id)}
                      <small className="network-sku">{row.sku_id}</small>
                    </td>
                    <td>{row.available_quantity}</td>
                    <td>{row.reserved_quantity}</td>
                    <td>
                      {count <= 0 ? (
                        <b className="network-bad">OUT OF STOCK</b>
                      ) : (
                        count
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Locations() {
  const [params, set] = useSearchParams();
  const list = useSnapshot('stores', stores, 15000);
  const selected = params.get('store');
  const active = selected
    ? list?.data?.find((s) => s.id === selected)
    : list?.data?.[0];
  return (
    <>
      {list?.error && (
        <p role="alert">
          Store updates unavailable. Last known details may be stale.
        </p>
      )}
      {!list ? (
        <p>Loading stores…</p>
      ) : (
        !list.error && !list.data?.length && <p>No stores registered.</p>
      )}
      <div className="network-locations">
        {list?.data?.map((s) => {
          const label = formatStoreName(s.store_code, s.name);
          return (
            <button
              key={s.id}
              aria-pressed={active?.id === s.id}
              title={s.store_code}
              onClick={() => set({ store: s.id }, { replace: true })}
            >
              <strong>{label}</strong>
              <span data-state={s.status}>{s.status}</span>
              <small>Load / Capacity</small>
              <b>
                {s.current_load} / {s.load_capacity}
              </b>
              <progress
                aria-label={label + ' load'}
                value={s.current_load}
                max={s.load_capacity}
              />
            </button>
          );
        })}
      </div>
      {active ? (
        <Stock
          key={active.id}
          id={active.id}
          name={formatStoreName(active.store_code, active.name)}
        />
      ) : (
        selected && list?.data && <p>Select an available store.</p>
      )}
    </>
  );
}

const statuses = {
  available: 'Available',
  assigned: 'Assigned',
  on_delivery: 'On Delivery',
  on_break: 'On Break',
  offline: 'Offline',
};
function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
}
export function shiftLabel(
  r: Pick<Schema['Rider'], 'status' | 'on_shift_since'>,
  now: number,
  limit?: number,
) {
  if (r.status === 'offline') return 'Offline';
  const start = Date.parse(r.on_shift_since ?? '');
  if (!Number.isFinite(start)) return 'No shift start';
  if (start > now) return 'Starts ' + formatStopTime(r.on_shift_since!);
  if (limit && now >= start + limit * 1000) return 'Expired*';
  return 'Started ' + duration((now - start) / 1000) + ' ago';
}
export function breakLabel(due: string | null, now: number) {
  const delta = Date.parse(due ?? '') - now;
  if (!Number.isFinite(delta)) return 'Not scheduled';
  if (delta <= 0) return 'Break overdue';
  return 'In ' + Math.ceil(delta / 60000) + ' min';
}
function Fleet() {
  const snapshot = useSnapshot('riders', riders, 15000);
  const scenario = useSnapshot('simulation', reference)?.data;
  const config = scenario?.optimization_config;
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  const rows = snapshot?.data;
  return (
    <>
      {snapshot?.error && (
        <p role="alert">
          Rider updates unavailable. Last known details may be stale.
        </p>
      )}
      {!snapshot ? (
        <p>Loading fleet…</p>
      ) : !rows?.length ? (
        !snapshot.error && <p>No riders registered.</p>
      ) : (
        <>
          <div className="network-summary">
            {Object.entries(statuses).map(([status, label]) => (
              <div key={status}>
                {label}
                <strong>
                  {rows.filter((r) => r.status === status).length}
                </strong>
              </div>
            ))}
          </div>
          <section className="network-card">
            <h2>Fleet safety</h2>
            <p>
              Reported availability does not guarantee assignment. Dispatch
              checks capacity, breaks and workload.
            </p>
            {config ? (
              <p>
                * Shift expiry uses the saved limits from{' '}
                {formatScenarioName(scenario?.name)} as a reference. Shift{' '}
                {duration(config.rider_max_shift_seconds)} · Daily workload{' '}
                {duration(config.rider_max_workload_seconds)}. Live limits may
                differ.
              </p>
            ) : (
              <p>Live shift end times and daily limits are unavailable.</p>
            )}
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {[
                      'Rider',
                      'Status',
                      'Batch load',
                      'Shift',
                      'Break due',
                      'Work today',
                    ].map((label) => (
                      <th key={label}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const shift = shiftLabel(
                      r,
                      now,
                      config?.rider_max_shift_seconds,
                    );
                    const due =
                      r.status === 'offline'
                        ? 'Off shift'
                        : r.status === 'on_break'
                          ? 'On break'
                          : breakLabel(r.break_due_at, now);
                    return (
                      <tr key={r.id}>
                        <td>
                          <Link to={'/riders/' + r.id} title={r.rider_code}>
                            {formatRiderLabel(r.id, r.name)}
                          </Link>
                        </td>
                        <td>
                          <span data-state={r.status}>
                            {statuses[r.status]}
                          </span>
                        </td>
                        <td
                          className={
                            r.current_order_count >= r.max_order_capacity
                              ? 'network-bad'
                              : ''
                          }
                        >
                          {r.current_order_count} / {r.max_order_capacity}
                        </td>
                        <td>
                          <span
                            data-state={
                              shift === 'Expired*' ? 'expired' : 'shift'
                            }
                          >
                            {shift}
                          </span>
                        </td>
                        <td
                          className={
                            due === 'Break overdue' ? 'network-bad' : ''
                          }
                        >
                          {due}
                        </td>
                        <td>{duration(r.workload_seconds_today)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}

export function NetworkInspector() {
  const [params, set] = useSearchParams();
  const fleet = params.get('tab') === 'riders';
  return (
    <section className="network-inspector">
      <header>
        <div>
          <small>Bengaluru · Operations</small>
          <h1>Network Inspector</h1>
        </div>
        <div className="network-switch">
          <button aria-pressed={!fleet} onClick={() => set({})}>
            Dark Stores &amp; Grocery Stock
          </button>
          <button aria-pressed={fleet} onClick={() => set({ tab: 'riders' })}>
            Riders &amp; Safety Limits
          </button>
        </div>
      </header>
      {fleet ? <Fleet /> : <Locations />}
    </section>
  );
}
