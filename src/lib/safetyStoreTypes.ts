// Safety Store (PPE) — shared by the server and the pages (safe in the browser).
import type { StockLevel } from '@/lib/storeStock';

/** The Safety Store is a VCSC-2 page; VCSC-1 keeps its safety items under Store & Procurement. */
export const SAFETY_STORE_SITE = 'vcsc2';

export type PersonKind = 'USER' | 'WORKER' | 'DRIVER';
export const PERSON_GROUP: Record<PersonKind, string> = { USER: 'Management', WORKER: 'Workers', DRIVER: 'Drivers' };

export type SafetyItemRow = {
  id: string;
  description: string;
  size: string;
  openingQty: number;
  unit: string | null;
  received: number;
  issued: number;
  balance: number;
  rate: number;
  minStock: number | null;
  remarks: string | null;
  active: boolean;
  level: StockLevel;
};

export type SafetyMovementRow = {
  id: string;
  kind: 'RECEIVE' | 'ISSUE';
  itemId: string;
  description: string;
  size: string;
  date: string; // YYYY-MM-DD
  quantity: number;
  rate: number;
  remarks: string | null;
  personKey: string | null; // "WORKER:<id>"
  personName: string | null;
  personDetail: string | null;
  createdBy: string;
};

/** Someone PPE can be issued to. `id` is "KIND:<id>". */
export type SafetyPerson = { id: string; kind: PersonKind; name: string; eid: string | null; detail: string; current: boolean };

export type SafetyStoreData = { items: SafetyItemRow[]; movements: SafetyMovementRow[]; people: SafetyPerson[]; oldItems: number };

export type PersonTotal = SafetyPerson & { quantity: number; amount: number; last: string | null };

export const SIZE_GROUPS: { label: string; sizes: string[] }[] = [
  { label: 'General', sizes: ['Free size'] },
  { label: 'Clothing and gloves', sizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'] },
  { label: 'Shoes and boots (UK)', sizes: ['UK 4', 'UK 5', 'UK 6', 'UK 7', 'UK 8', 'UK 9', 'UK 10', 'UK 11', 'UK 12'] },
  { label: 'Shoes and boots (EU)', sizes: ['EU 37', 'EU 38', 'EU 39', 'EU 40', 'EU 41', 'EU 42', 'EU 43', 'EU 44', 'EU 45', 'EU 46'] },
];
export const ALL_SIZES = SIZE_GROUPS.flatMap((g) => g.sizes);

/** Suggestions only: any unit can be typed. */
export const UNITS = ['nos', 'pairs', 'sets', 'pcs', 'boxes', 'packets', 'rolls'];

/** The items a Master Data list shows for its stock filter and search. */
export function matchItems(items: SafetyItemRow[], level: string, search: string) {
  const q = search.trim().toLowerCase();
  return [...items.filter((i) => i.active), ...items.filter((i) => !i.active)].filter(
    (i) => (level === 'ALL' || (i.active && i.level === level)) && (!q || `${i.description} ${i.size} ${i.remarks ?? ''}`.toLowerCase().includes(q))
  );
}

export const sizeLabel = (s: string) => s || 'No size';
export const amountOf = (quantity: number, rate: number) => Math.round(quantity * rate * 100) / 100;
export const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** Descriptions and sizes in the order people expect: S before M, UK 8 before UK 10. */
export function byItem(a: { description: string; size: string }, b: { description: string; size: string }) {
  const rank = (s: string) => (ALL_SIZES.includes(s) ? ALL_SIZES.indexOf(s) : ALL_SIZES.length);
  return a.description.localeCompare(b.description) || rank(a.size) - rank(b.size) || a.size.localeCompare(b.size, undefined, { numeric: true });
}

/** What each person has been issued, between two days (inclusive) if given. */
export function personTotals(people: SafetyPerson[], movements: SafetyMovementRow[], from = '', to = ''): PersonTotal[] {
  const totals = new Map<string, PersonTotal>(people.map((p) => [p.id, { ...p, quantity: 0, amount: 0, last: null }]));
  for (const m of movements) {
    if (m.kind !== 'ISSUE' || !m.personKey || (from && m.date < from) || (to && m.date > to)) continue;
    const t = totals.get(m.personKey);
    if (!t) continue;
    t.quantity = r3(t.quantity + m.quantity);
    t.amount = Math.round((t.amount + amountOf(m.quantity, m.rate)) * 100) / 100;
    if (!t.last || m.date > t.last) t.last = m.date;
  }
  return [...totals.values()];
}

/** One item's record, oldest first, with the balance after each line. */
export function itemRecord(item: SafetyItemRow, movements: SafetyMovementRow[]) {
  let balance = item.openingQty;
  return movements
    .filter((m) => m.itemId === item.id)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.kind === b.kind ? 0 : a.kind === 'RECEIVE' ? -1 : 1))
    .map((m) => ({ ...m, balance: (balance = r3(balance + (m.kind === 'RECEIVE' ? m.quantity : -m.quantity))) }));
}
