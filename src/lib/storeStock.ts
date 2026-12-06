// Stock level rules for Store & Procurement items — pure, safe on the client.
//
//   on hand   = ToolEquipment.quantity (used quantities are taken off it when a
//               return is recorded; receipts add to it)
//   out       = claimed by open requisitions (requested or issued, not returned)
//   available = on hand − out

export type StockLevel = 'OUT' | 'LOW' | 'OK' | 'UNTRACKED';

export function availableOf(item: { quantity: number | null; checkedOutCount: number }) {
  return item.quantity == null ? null : item.quantity - item.checkedOutCount;
}

export function stockLevel(item: { quantity: number | null; checkedOutCount: number; minStock: number | null }): StockLevel {
  const avail = availableOf(item);
  if (avail == null) return 'UNTRACKED';
  if (avail <= 0) return 'OUT';
  if (item.minStock != null && avail <= item.minStock) return 'LOW';
  return 'OK';
}

export const STOCK_LABEL: Record<StockLevel, string> = {
  OUT: 'Out of stock',
  LOW: 'Low stock',
  OK: 'In stock',
  UNTRACKED: 'Not tracked',
};

export const STOCK_COLOR: Record<StockLevel, { fg: string; bg: string }> = {
  OUT: { fg: '#8e1b1b', bg: '#f8d7d7' },
  LOW: { fg: '#8a4b00', bg: '#fce6c4' },
  OK: { fg: '#1b5e20', bg: '#d7edd8' },
  UNTRACKED: { fg: '#67706a', bg: '#f3f4f1' },
};

/** "GS-002 · Gypsum Screw — 25mm" */
export function itemDisplay(t: { code?: string | null; name: string; specification?: string | null }) {
  return `${t.code ? `${t.code} · ` : ''}${t.name}${t.specification ? ` — ${t.specification}` : ''}`;
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
/** Same item = same store, same name and same specification (case/spacing ignored). */
export const itemKey = (name: string, spec: string | null | undefined) => `${norm(name)}|${norm(spec)}`;
