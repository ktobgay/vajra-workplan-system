import { otHoursSplit, otRates, workerPay, REGULAR_DAY_HOURS } from './otWages';

/**
 * HR Expenditure (Section A of the Daily Work Report): one row per Area of
 * Workplace, and inside it who worked there under which unit. The report PDF
 * and the "Workers & amount" trace both use hrAreas(), so they always agree.
 * Safe to import in the browser (no database here).
 */

export type HrWorkerInput = {
  onLeave: boolean;
  wage: number | null;
  otNormalWage?: number | null;
  otOddWage?: number | null;
  otHours: number | null;
  otOddHours?: number | null;
  halfDay: boolean;
  share?: number;
  transferStatus?: string | null;
  worker: { name: string };
};

export type HrGroupInput<W extends HrWorkerInput> = { order: number; siteLocation: string; remarks: string[]; workers: W[] };

export type HrArea<G> = { site: string; workers: number; amount: number; remarks: string[]; groups: G[] };

/** Groups of different units at the same place are clubbed: workers and amounts added up, work descriptions merged. */
export function hrAreas<W extends HrWorkerInput, G extends HrGroupInput<W>>(groups: G[]): { areas: HrArea<G>[]; missingWage: string[] } {
  const missing = new Set<string>();
  const areas = new Map<string, HrArea<G>>();
  for (const g of [...groups].sort((a, b) => a.order - b.order)) {
    const working = g.workers.filter((w) => !w.onLeave);
    const key = (g.siteLocation || '').trim().toLowerCase();
    const area = areas.get(key) ?? { site: g.siteLocation, workers: 0, amount: 0, remarks: [], groups: [] };
    area.workers += working.length;
    let amount = 0;
    for (const w of working) {
      const pay = workerPay(w);
      if (pay == null) missing.add(w.worker.name);
      else amount += pay;
    }
    area.amount += amount;
    for (const r of g.remarks) if (!area.remarks.some((x) => x.trim().toLowerCase() === r.trim().toLowerCase())) area.remarks.push(r);
    area.groups.push(g);
    areas.set(key, area);
  }
  return { areas: [...areas.values()], missingWage: [...missing] };
}

/** One worker's amount, split into the parts it is made of. */
export type HrWorkerLine = {
  name: string;
  designation: string;
  /** The work they were put on, when the head chose one. */
  work: string;
  /** e.g. sent by another unit, or moved here during the day. */
  note: string;
  wage: number | null;
  hours: number;
  dayPay: number;
  otNormal: number;
  otNormalRate: number;
  otOdd: number;
  otOddRate: number;
  amount: number;
};

export type HrUnit = {
  id: string;
  unit: string;
  heads: string[];
  count: number;
  amount: number;
  workers: HrWorkerLine[];
  /** Workers whose names and wages this person may not see (another head's). */
  hidden: number;
};

export type HrTraceArea = { site: string; count: number; amount: number; units: HrUnit[] };
export type HrTrace = { date: string; projectName: string; areas: HrTraceArea[]; total: number; count: number; missingWage: string[] };

export function payParts(w: HrWorkerInput) {
  const day = (w.halfDay ? 0.5 : 1) * (w.share ?? 1);
  const ot = otHoursSplit(w.otHours, w.otOddHours);
  const rate = otRates(w);
  return {
    wage: w.wage,
    hours: Math.round(day * REGULAR_DAY_HOURS * 100) / 100,
    dayPay: (w.wage ?? 0) * day,
    otNormal: ot.normal,
    otNormalRate: rate.normal,
    otOdd: ot.odd,
    otOddRate: rate.odd,
    amount: workerPay(w) ?? 0,
  };
}

export const HR_RULE = 'Amount = Daily wage × hours ÷ 8 + Normal OT hours × rate + Odd OT hours × rate';
