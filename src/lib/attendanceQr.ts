// QR codes for Daily Attendance. Each person's ID card carries a QR that holds
//   https://<app>/daily-attendance/scan?c=<site>.<U|W|D>.<id>
// The site is in the code because each site has its own database. It's a link
// so scanning it with the phone's normal camera also opens the scan page; the
// in-app scanner just reads the c= part.
import type { AttendanceKind } from './dailyAttendance';

const KIND_LETTER: Record<AttendanceKind, string> = { USER: 'U', WORKER: 'W', DRIVER: 'D' };
const LETTER_KIND: Record<string, AttendanceKind> = { U: 'USER', W: 'WORKER', D: 'DRIVER' };

export const attendanceCode = (site: string, kind: AttendanceKind, id: string) => `${site}.${KIND_LETTER[kind]}.${id}`;

export function attendanceQrUrl(origin: string, site: string, kind: AttendanceKind, id: string) {
  return `${origin.replace(/\/$/, '')}/daily-attendance/scan?c=${attendanceCode(site, kind, id)}`;
}

/** Reads a scanned QR (the full link, or just the code) → { site, kind, id }, or null if it isn't one of ours. */
export function parseAttendanceCode(raw: string): { site: string; kind: AttendanceKind; id: string } | null {
  let code = raw.trim();
  try {
    const u = new URL(code);
    code = u.searchParams.get('c') ?? '';
  } catch {
    // not a link — treat it as the bare code
  }
  const m = /^([a-z0-9]+)\.([UWD])\.([A-Za-z0-9_-]{6,})$/.exec(code);
  return m ? { site: m[1], kind: LETTER_KIND[m[2]], id: m[3] } : null;
}

// Bhutan Time is UTC+6 all year (no daylight saving).
const BT_OFFSET_MS = 6 * 60 * 60 * 1000;
/** Scanned after this (Bhutan time) → Late Present. */
export const LATE_AFTER = { hour: 7, minute: 45 };

/** Today's date in Bhutan as 'YYYY-MM-DD', and the time there in minutes since midnight. */
export function bhutanNow(now = new Date()) {
  const bt = new Date(now.getTime() + BT_OFFSET_MS);
  return { date: bt.toISOString().slice(0, 10), minutes: bt.getUTCHours() * 60 + bt.getUTCMinutes(), time: bt.toISOString().slice(11, 16) };
}
export const isLate = (minutes: number) => minutes > LATE_AFTER.hour * 60 + LATE_AFTER.minute;
