/**
 * Overtime is entered in hours. The first block, 5 hours (5–10pm), is "normal"
 * OT and earns one normal-OT wage; after 10pm every further full 2 hours is
 * "odd" OT and earns one odd-OT wage. Only completed blocks count: 5h = 1
 * normal, 7h = +1 odd, 9h = +2 odd; under 5h = nothing.
 */
export function otBlocks(hours: number | null | undefined): { normal: number; odd: number } {
  const h = hours ?? 0;
  if (h < 5) return { normal: 0, odd: 0 };
  return { normal: 1, odd: Math.floor((h - 5) / 2) };
}

/** Total OT blocks (normal + odd) — kept for callers that only need a count. */
export function otWageUnits(hours: number | null | undefined): number {
  const b = otBlocks(hours);
  return b.normal + b.odd;
}

export type PayInput = {
  wage: number | null;
  otNormalWage?: number | null;
  otOddWage?: number | null;
  otHours: number | null;
  halfDay: boolean;
  /** Fraction of the day's wage this row bears (ad-hoc split across sites). */
  share?: number | null;
  /** 'PENDING' ad-hoc moves cost nothing until the receiving head accepts. */
  transferStatus?: string | null;
};

/**
 * One worker's pay for a day: daily wage (halved on a half day) plus OT.
 * Technicians carry their own normal/odd OT rates; where one isn't set, OT is
 * paid at the daily wage (the original behaviour, still used for MSW).
 * Returns null when no daily wage is set.
 */
export function workerPay(w: PayInput): number | null {
  if (w.wage == null) return null;
  if (w.transferStatus === 'PENDING') return 0;
  const { normal, odd } = otBlocks(w.otHours);
  const normalRate = w.otNormalWage ?? w.wage;
  const oddRate = w.otOddWage ?? w.wage;
  return w.wage * (w.halfDay ? 0.5 : 1) * (w.share ?? 1) + normal * normalRate + odd * oddRate;
}
