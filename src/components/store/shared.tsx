'use client';

import { Trash2 } from 'lucide-react';
import { STOCK_COLOR, STOCK_LABEL, type StockLevel } from '@/lib/storeStock';

export type StoreItem = {
  id: string;
  code: string | null;
  name: string;
  specification: string | null;
  unit: string | null;
  rate: number | null;
  quantity: number | null;
  minStock: number | null;
  active: boolean;
  checkedOutCount: number;
  orgNodeId: string | null;
  orgNode: { id: string; name: string } | null;
};

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const res = await fetch(url, init);
  const d = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, error: d.error || 'Something went wrong.' };
  return { ok: true, data: d as T };
}

export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso)) : '';

export const fmtLongDate = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));

export const money = (n: number | null | undefined) =>
  n == null ? '—' : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const qty = (n: number | null | undefined, unit?: string | null) => (n == null ? '—' : `${+n.toFixed(3)}${unit ? ` ${unit}` : ''}`);

export const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export function StockBadge({ level }: { level: StockLevel }) {
  const c = STOCK_COLOR[level];
  return (
    <span className="stock-badge" style={{ color: c.fg, background: c.bg }}>
      {STOCK_LABEL[level]}
    </span>
  );
}

/**
 * Store head deletes requisition lines (also drops them from the Issued
 * Register) — one line, or every line for a site. Returns '' on success,
 * 'cancelled', or an error message.
 */
export async function deleteRequisitionLines(ids: string[], label: string): Promise<string> {
  const what = ids.length === 1 ? label : `all ${ids.length} items for ${label}`;
  if (!confirm(`Delete ${what}?\n\nRemoved from Requisitions and the Issued Register. Any quantity already taken off stock is put back.\nThis cannot be undone.`))
    return 'cancelled';
  const res =
    ids.length === 1
      ? await fetch(`/api/store/requisitions/${ids[0]}`, { method: 'DELETE' })
      : await fetch('/api/store/requisitions', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
  if (res.ok) return '';
  const d = await res.json().catch(() => ({}));
  return d.error || 'Could not delete.';
}

export function DeleteButton({ onClick, title = 'Delete', label }: { onClick: () => void; title?: string; label?: string }) {
  return (
    <button type="button" className={label ? 'btn-delete-text' : 'icon-delete-btn'} title={title} aria-label={title} onClick={onClick}>
      <Trash2 size={label ? 14 : 15} />
      {label}
    </button>
  );
}

export function ErrorCard({ msg }: { msg: string }) {
  if (!msg) return null;
  return (
    <div className="card" style={{ borderColor: 'var(--danger)', color: 'var(--danger)', padding: '10px 14px' }}>
      {msg}
    </div>
  );
}

/** A row of pill buttons used as a filter. */
export function Chips<K extends string>({ value, onChange, options }: { value: K; onChange: (k: K) => void; options: { key: K; label: string; count?: number }[] }) {
  return (
    <div className="chip-row">
      {options.map((o) => (
        <button key={o.key} type="button" className={`chip${value === o.key ? ' chip-active' : ''}`} onClick={() => onChange(o.key)}>
          {o.label}
          {o.count != null && <span className="chip-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Groups items by their store for <Combobox sections>. */
export function sectionsByStore(items: StoreItem[]) {
  const map = new Map<string, StoreItem[]>();
  for (const t of items) {
    const k = t.orgNode?.name ?? 'Shared (all stores)';
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(t);
  }
  return [...map.entries()].map(([label, options]) => ({ label, options }));
}
