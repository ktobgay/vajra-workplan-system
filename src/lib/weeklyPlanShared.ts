// Weekly Plan helpers that are safe in the browser (no database here).

export const WEEKLY_STATUSES = [
  { key: 'NOT_STARTED', label: 'Not started' },
  { key: 'ONGOING', label: 'Ongoing' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'CANCELLED', label: 'Cancelled' },
] as const;

export type WeeklyStatus = (typeof WEEKLY_STATUSES)[number]['key'];
export const WEEKLY_STATUS_KEYS: string[] = WEEKLY_STATUSES.map((s) => s.key);
export const weeklyStatusLabel = (key: string) => WEEKLY_STATUSES.find((s) => s.key === key)?.label ?? key;

/** What VCSC-2 adds to a work item. */
export type WeeklyExtras = {
  materials: { toolId: string; quantity: number; code: string | null; name: string; specification: string | null; unit: string | null }[];
  vehicles: { id: string; label: string }[];
  drawings: { id: string; fileName: string; size: number }[];
};
export const DRAWING_MAX_BYTES = 10 * 1024 * 1024;
export const DRAWINGS_PER_ITEM = 10;

/** 'YYYY-MM-DD' of a stored date (dates are saved at UTC midnight). */
export function isoDay(d: string | Date | null | undefined): string {
  if (!d) return '';
  return (typeof d === 'string' ? d : d.toISOString()).slice(0, 10);
}

/** Days from start to end, both counted (3 Dec – 4 Dec = 2). Null if either is missing or end is before start. */
export function daysBetween(start: string | Date | null | undefined, end: string | Date | null | undefined): number | null {
  const s = isoDay(start);
  const e = isoDay(end);
  if (!s || !e) return null;
  const diff = Math.round((Date.parse(e) - Date.parse(s)) / 86400000);
  return diff < 0 ? null : diff + 1;
}

/** 'DD/MM/YYYY' like the plan sheets. */
export function formatDay(d: string | Date | null | undefined): string {
  const s = isoDay(d);
  if (!s) return '';
  const [y, m, day] = s.split('-');
  return `${day}/${m}/${y}`;
}

/**
 * Code prefix for a project or site name: one word gives its first three
 * letters ("Office" -> "OFF"), several words their initials
 * ("Training Hall" -> "TH").
 */
export function codePrefix(name: string): string {
  const words = name
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'WK';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words
    .map((w) => w[0])
    .join('')
    .slice(0, 4)
    .toUpperCase();
}
