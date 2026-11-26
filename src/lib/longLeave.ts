// Long leave from Master Data: either "until further notice" (onLongLeave)
// or a date range (longLeaveFrom … longLeaveTo, To optional = open-ended).
// Dates are stored as UTC midnight of the calendar day.

export type LongLeaveFields = {
  onLongLeave: boolean;
  longLeaveFrom?: Date | string | null;
  longLeaveTo?: Date | string | null;
};

const dayKey = (d: Date | string) => (typeof d === 'string' ? d : d.toISOString()).slice(0, 10);

/** Is this worker on long leave on `day` (defaults to today, UTC)? */
export function isOnLongLeave(w: LongLeaveFields, day: Date | string = new Date()): boolean {
  if (w.onLongLeave) return true;
  if (!w.longLeaveFrom) return false;
  const d = dayKey(day);
  if (d < dayKey(w.longLeaveFrom)) return false;
  return !w.longLeaveTo || d <= dayKey(w.longLeaveTo);
}

/** "YYYY-MM-DD" → UTC-midnight Date, or null for blank/invalid. */
export function parseLeaveDate(v: unknown): Date | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}
