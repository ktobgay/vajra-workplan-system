'use client';

import { useEffect, useMemo, useState } from 'react';
import type { FifoLedger } from '@/lib/fifoTypes';
import { availableOf, stockLevel, type StockLevel } from '@/lib/storeStock';
import { Chips, ErrorCard, StockBadge, money, qty, type StoreItem } from './shared';

type Filter = 'ALERTS' | 'OUT' | 'LOW' | 'ALL';

/** Every tracked item with what's on hand, out and available, and its minimum level. */
export function StockTab({ items, canEdit, reload }: { items: StoreItem[]; canEdit: boolean; reload: () => Promise<void> }) {
  const [filter, setFilter] = useState<Filter>('ALERTS');
  const [store, setStore] = useState('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  const [values, setValues] = useState(new Map<string, { rate: number; value: number }>());

  // Batches come oldest first, the order they are used in.
  useEffect(() => {
    fetch('/api/store/fifo-valuation', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<FifoLedger>) : null))
      .then((d) => {
        const m = new Map<string, { rate: number; value: number }>();
        for (const b of d?.batches ?? []) {
          if (b.qtyRemaining <= 0) continue;
          const v = m.get(b.toolId) ?? { rate: b.landedUnitRate, value: 0 };
          m.set(b.toolId, { rate: v.rate, value: v.value + b.qtyRemaining * b.landedUnitRate });
        }
        setValues(m);
      })
      .catch(() => {});
  }, [items]);

  const rows = useMemo(() => items.filter((t) => t.active).map((t) => ({ ...t, level: stockLevel(t) as StockLevel, available: availableOf(t) })), [items]);
  const counts = useMemo(
    () => ({
      OUT: rows.filter((r) => r.level === 'OUT').length,
      LOW: rows.filter((r) => r.level === 'LOW').length,
      ALL: rows.length,
    }),
    [rows]
  );
  const stores = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of rows) m.set(t.orgNodeId ?? '__shared', t.orgNode?.name ?? 'Shared (all stores)');
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter((r) => {
        if (filter === 'ALERTS' && r.level !== 'OUT' && r.level !== 'LOW') return false;
        if ((filter === 'OUT' || filter === 'LOW') && r.level !== filter) return false;
        if (store && (r.orgNodeId ?? '__shared') !== store) return false;
        if (q && ![r.code, r.name, r.specification].some((v) => v?.toLowerCase().includes(q))) return false;
        return true;
      })
      .sort((a, b) => {
        const rank = { OUT: 0, LOW: 1, OK: 2, UNTRACKED: 3 };
        return rank[a.level] - rank[b.level] || (a.code ?? a.name).localeCompare(b.code ?? b.name);
      });
  }, [rows, filter, store, search]);

  async function saveMin(t: StoreItem, v: string) {
    const next = v.trim() === '' ? null : Number(v);
    if (next === t.minStock || (next != null && (!Number.isFinite(next) || next < 0))) return;
    setError('');
    const res = await fetch(`/api/tools-equipment/${t.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ minStock: next }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Could not save the minimum level.');
    }
    await reload();
  }

  return (
    <div>
      <div className="store-alert-strip">
        <button type="button" className="store-alert" style={{ borderColor: counts.OUT ? '#e8b4b4' : undefined }} onClick={() => setFilter('OUT')}>
          <strong style={{ color: counts.OUT ? '#8e1b1b' : undefined }}>{counts.OUT}</strong>
          <span>Out of stock</span>
        </button>
        <button type="button" className="store-alert" style={{ borderColor: counts.LOW ? '#f0cf9a' : undefined }} onClick={() => setFilter('LOW')}>
          <strong style={{ color: counts.LOW ? '#8a4b00' : undefined }}>{counts.LOW}</strong>
          <span>At or below minimum level</span>
        </button>
        <button type="button" className="store-alert" onClick={() => setFilter('ALL')}>
          <strong>{counts.ALL}</strong>
          <span>Items in Master Data</span>
        </button>
      </div>

      <div className="store-toolbar">
        <Chips<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { key: 'ALERTS', label: 'Needs attention', count: counts.OUT + counts.LOW },
            { key: 'OUT', label: 'Out of stock', count: counts.OUT },
            { key: 'LOW', label: 'Low', count: counts.LOW },
            { key: 'ALL', label: 'All items', count: counts.ALL },
          ]}
        />
        <select value={store} onChange={(e) => setStore(e.target.value)} style={{ maxWidth: 220 }}>
          <option value="">All stores</option>
          {stores.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <input type="search" placeholder="Search code or name…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ErrorCard msg={error} />
      {!canEdit && <p className="meta" style={{ marginTop: 0 }}>Minimum levels can only be changed by the Store & Procurement head.</p>}

      <div className="card" style={{ padding: 0 }}>
        <div className="table-scroll">
          <table className="plan-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Item</th>
                <th>Store</th>
                <th>On hand</th>
                <th>Out</th>
                <th>Available</th>
                <th title="Alert when available stock falls to this level">Min. level</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }} title="What the next one issued costs, with GST and charges">Unit rate</th>
                <th style={{ textAlign: 'right' }} title="What is in the store now, at what each batch cost">Stock value</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((t) => (
                <tr key={t.id}>
                  <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{t.code ?? '—'}</td>
                  <td>
                    {t.name}
                    {t.specification && <div className="meta">{t.specification}</div>}
                  </td>
                  <td className="meta">{t.orgNode?.name ?? 'Shared'}</td>
                  <td>{qty(t.quantity, t.unit)}</td>
                  <td>{t.checkedOutCount ? qty(t.checkedOutCount, t.unit) : <span className="meta">0</span>}</td>
                  <td style={{ fontWeight: 700 }}>{qty(t.available, t.unit)}</td>
                  <td>
                    {canEdit ? (
                      <input
                        key={`${t.id}-${t.minStock}`}
                        type="number"
                        min={0}
                        defaultValue={t.minStock ?? ''}
                        placeholder="—"
                        style={{ width: 76 }}
                        onBlur={(e) => saveMin(t, e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                      />
                    ) : (
                      qty(t.minStock, t.unit)
                    )}
                  </td>
                  <td>
                    <StockBadge level={t.level} />
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{money(values.get(t.id)?.rate ?? t.rate)}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700 }}>{money(values.get(t.id)?.value)}</td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={10} className="meta">
                    {filter === 'ALERTS' ? 'All good — nothing is out of stock or below its minimum level.' : 'No items match.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
