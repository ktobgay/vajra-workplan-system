/** A full regular working day, in hours. A worker split across sites is paid by the hours spent at each. */
export const REGULAR_DAY_HOURS = 8;

/** Overtime hours 1–5 are "normal" OT; every hour after the 5th is "odd" OT. */
export const NORMAL_OT_HOURS = 5;

/**
 * OJT trainees get one OT rate for 5 OT hours, pro-rata for any other number
 * of hours. Stored as the same per-hour rate for normal and odd OT hours, so
 * the usual pay rule (workerPay) gives otHours × rate ÷ 5.
 */
export function ojtRatesFrom5h(ratePer5h: number | null) {
  const perHour = ratePer5h == null ? null : Math.round((ratePer5h / NORMAL_OT_HOURS) * 10000) / 10000;
  return { otNormalWage: perHour, otOddWage: perHour };
}

/** The OJT "OT rate for 5 hours" from its stored per-hour rate. */
export function ojtRatePer5h(perHour: number | null | undefined) {
  return perHour == null ? null : Math.round(perHour * NORMAL_OT_HOURS * 100) / 100;
}

/**
 * Normal / Odd OT hours. `hours` is the total OT; `oddHours` is how many of
 * them were entered as Odd OT at day-end. Older rows have no oddHours and
 * fall back to the automatic split (hours 1–5 normal, the rest odd).
 */
export function otHoursSplit(hours: number | null | undefined, oddHours?: number | null): { normal: number; odd: number } {
  const h = Math.max(0, hours ?? 0);
  if (oddHours != null) {
    const odd = Math.min(h, Math.max(0, oddHours));
    return { normal: h - odd, odd };
  }
  return { normal: Math.min(h, NORMAL_OT_HOURS), odd: Math.max(0, h - NORMAL_OT_HOURS) };
}

/**
 * A day-end request body's { otNormalHours, otOddHours } → the stored
 * { otHours (total), otOddHours }. undefined when neither was sent; a string
 * error when either isn't a number ≥ 0. Blank counts as 0 (both blank = no OT).
 */
export function parseOtParts(body: { otNormalHours?: unknown; otOddHours?: unknown }):
  | { otHours: number | null; otOddHours: number | null }
  | string
  | undefined {
  if (body.otNormalHours === undefined && body.otOddHours === undefined) return undefined;
  const num = (v: unknown) => (v === '' || v == null ? null : Number(v));
  const n = num(body.otNormalHours);
  const o = num(body.otOddHours);
  if ((n != null && (!Number.isFinite(n) || n < 0)) || (o != null && (!Number.isFinite(o) || o < 0))) {
    return 'OT hours must be 0 or more.';
  }
  if (n == null && o == null) return { otHours: null, otOddHours: null };
  return { otHours: (n ?? 0) + (o ?? 0), otOddHours: o ?? 0 };
}

export type PayInput = {
  wage: number | null;
  /** Per-hour rate for OT hours 1–5 (technicians). */
  otNormalWage?: number | null;
  /** Per-hour rate for OT hours after the 5th (technicians). */
  otOddWage?: number | null;
  otHours: number | null;
  /** Of otHours, the Odd OT hours (null = automatic split). */
  otOddHours?: number | null;
  halfDay: boolean;
  /** Fraction of the regular day spent at this site (hours ÷ 8). */
  share?: number | null;
  /** 'PENDING' ad-hoc moves cost nothing until the receiving head accepts. */
  transferStatus?: string | null;
};

/**
 * Hourly OT rates. Technicians carry their own per-hour Normal/Odd OT rates
 * (Master Data). Workers without them keep the original rule: 5 normal OT
 * hours = one daily wage, and every 2 odd OT hours = one daily wage.
 */
export function otRates(w: Pick<PayInput, 'wage' | 'otNormalWage' | 'otOddWage'>) {
  const wage = w.wage ?? 0;
  return {
    normal: w.otNormalWage ?? wage / NORMAL_OT_HOURS,
    odd: w.otOddWage ?? wage / 2,
  };
}

/**
 * One worker's pay at one site for a day:
 *   daily wage × (hours at this site ÷ 8), halved on a half day
 *   + normal OT hours × normal rate + odd OT hours × odd rate.
 * Returns null when no daily wage is set.
 */
export function workerPay(w: PayInput): number | null {
  if (w.wage == null) return null;
  if (w.transferStatus === 'PENDING') return 0;
  const { normal, odd } = otHoursSplit(w.otHours, w.otOddHours);
  const rate = otRates(w);
  return w.wage * (w.halfDay ? 0.5 : 1) * (w.share ?? 1) + normal * rate.normal + odd * rate.odd;
}

/** Regular hours this row pays for (a legacy half-day row counts half). */
export function rowHours(w: { share: number; halfDay?: boolean }) {
  return shareToHours(w.share * (w.halfDay ? 0.5 : 1));
}

/** Fraction of the day ↔ hours, rounded to the quarter hour for display. */
export function shareToHours(share: number) {
  return Math.round(share * REGULAR_DAY_HOURS * 4) / 4;
}
