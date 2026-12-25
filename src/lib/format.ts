/**
 * Formats a Date as a "YYYY-MM-DD" string using its *local* calendar date —
 * never use `date.toISOString().slice(0, 10)` for this. `toISOString()`
 * converts to UTC first, so for any positive-offset timezone (Bhutan/India,
 * UTC+6/+5:30) a local midnight — or any local time before the offset hour,
 * e.g. before 6am in Bhutan — falls on the *previous* UTC calendar day,
 * silently sending the wrong date to an API. This reads the date's own
 * local year/month/day components instead, so it always matches what the
 * browser's own clock and `<input type="date">` show.
 */
export function toLocalISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Formats a "HH:MM" 24h time value (from <input type="time">) as "5:00 PM". */
export function formatTime12h(t: string | null | undefined): string {
  if (!t) return '';
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) return t; // not our format (e.g. legacy free text) — show as-is
  let h = parseInt(m[1], 10);
  const min = m[2];
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h === 0) h = 12;
  return `${h}:${min}${suffix}`;
}

export function formatDateDMY(input: string | Date | null | undefined): string {
  if (!input) return '—';
  if (typeof input === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(input.trim());
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  }
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return String(input);
  const day = String(d.getDate()).padStart(2, '0');
  const mon = String(d.getMonth() + 1).padStart(2, '0');
  return `${day}-${mon}-${d.getFullYear()}`;
}

export function formatDateTime12h(input: string | Date | null | undefined): string {
  if (!input) return '—';
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return String(input);
  const datePart = formatDateDMY(d);
  let h = d.getHours();
  const min = String(d.getMinutes()).padStart(2, '0');
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${datePart} ${h}:${min} ${suffix}`;
}
