import { prisma } from './prisma';
import { overrideFor } from '@/lib/access';
import { otHoursSplit, otRates, REGULAR_DAY_HOURS } from './otWages';
import { plannedDriversByGroup } from './plannedDrivers';
import { resolveNodeHeadUserId } from './org';

// ---------------------------------------------------------------------------
// Categories — one Muster Roll per category per month.
// ---------------------------------------------------------------------------
export const MR_CATEGORIES = [
  { key: 'MSW', title: 'Multi-Skill Workers', short: 'MSW' },
  { key: 'TECHNICIAN', title: 'Technicians', short: 'Technician' },
  { key: 'OJT', title: 'On-the-Job Trainees (OJT)', short: 'OJT' },
  { key: 'ASSISTANT', title: 'Assistants', short: 'Assistant' },
  { key: 'FOREIGN', title: 'Foreign Workers', short: 'Foreign Workers' },
  { key: 'DRIVER', title: 'Drivers / Operators', short: 'Drivers' },
] as const;
export type MrCategory = (typeof MR_CATEGORIES)[number]['key'];
export const isMrCategory = (k: string): k is MrCategory => MR_CATEGORIES.some((c) => c.key === k);
export const mrCategoryTitle = (k: string) => MR_CATEGORIES.find((c) => c.key === k)?.title ?? k;

export type MrStatus = 'DRAFT' | 'PREPARED' | 'VERIFIED' | 'APPROVED';

/** LP: the first 2 in a month are free; every LP after that costs one day's wage. Each Absent costs one day's wage. */
export const FREE_LP_PER_MONTH = 2;
export const HC_RATE = 0.01;

/** Regular employees: paid the full month (every calendar day) as Regular Wage; OT and fines still apply. */
export const FULL_MONTH_CATEGORIES: MrCategory[] = ['TECHNICIAN', 'DRIVER'];
export function daysInMonth(month: string) {
  const r = monthRange(month);
  return r ? Math.round((r.to.getTime() - r.from.getTime()) / 86400000) : 0;
}

export type Adjustment = { advance?: number | null; rental?: number | null; remarks?: string | null };

export type MrRow = {
  key: string; // 'W:<workerId>' | 'D:<driverVehicleId>'
  name: string;
  accountNumber: string | null;
  cidNumber: string | null;
  tpn: string | null;
  designation: string;
  regular: number; // days (8 h = 1)
  overtime: number; // days (5 OT h = 1, each 2 h after that = 1; own OT rates count as their pay ÷ daily wage)
  total: number;
  rate: number | null;
  lpCount: number;
  absentCount: number;
  fineDays: number;
  fine: number;
  amount: number;
  advance: number;
  rental: number;
  hc: number;
  net: number;
  remarks: string;
};

export type MrTotals = { amount: number; hc: number; advance: number; rental: number; net: number; fine: number; people: number };

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** 'YYYY-MM' → [first day, first day of next month) in UTC, or null. */
export function monthRange(month: string): { from: Date; to: Date } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  if (mo < 0 || mo > 11) return null;
  return { from: new Date(Date.UTC(y, mo, 1)), to: new Date(Date.UTC(y, mo + 1, 1)) };
}

export function monthLabel(month: string) {
  const r = monthRange(month);
  return r ? new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(r.from) : month;
}

function workerCategory(w: { category: string | null; nationality: string }): MrCategory {
  if (w.category === 'TECHNICIAN' || w.category === 'OJT' || w.category === 'ASSISTANT' || w.category === 'FOREIGN') return w.category;
  if (w.nationality === 'FOREIGN') return 'FOREIGN';
  return 'MSW';
}

/** Money for one row once days, fines and HR's adjustments are known. */
function finishRow(base: Omit<MrRow, 'fine' | 'amount' | 'advance' | 'rental' | 'hc' | 'net' | 'remarks' | 'total' | 'fineDays'>, adj: Adjustment | undefined): MrRow {
  const total = r2(base.regular + base.overtime);
  const fineDays = Math.max(0, base.lpCount - FREE_LP_PER_MONTH) + base.absentCount;
  const rate = base.rate ?? 0;
  const fine = r2(fineDays * rate);
  const amount = r2(Math.max(0, total * rate - fine));
  const hc = r2(amount * HC_RATE);
  const advance = r2(num(adj?.advance));
  const rental = r2(num(adj?.rental));
  return {
    ...base,
    total,
    fineDays,
    fine,
    amount,
    advance,
    rental,
    hc,
    net: r2(amount - hc - advance - rental),
    remarks: (adj?.remarks ?? '').toString(),
  };
}

export function totalsOf(rows: MrRow[]): MrTotals {
  const sum = (k: keyof MrRow) => r2(rows.reduce((s, r) => s + num(r[k]), 0));
  return { amount: sum('amount'), hc: sum('hc'), advance: sum('advance'), rental: sum('rental'), net: sum('net'), fine: sum('fine'), people: rows.length };
}

/** LP and Absent counts per subject ('W:id' / 'D:id') for the month, from Daily Attendance. */
async function attendanceCounts(from: Date, to: Date) {
  const rows = await prisma.dailyAttendance.findMany({
    where: { date: { gte: from, lt: to }, status: { in: ['LATE_PRESENT', 'ABSENT'] as any } },
    select: { workerId: true, driverVehicleId: true, status: true },
  });
  const counts = new Map<string, { lp: number; absent: number }>();
  for (const r of rows) {
    const key = r.workerId ? `W:${r.workerId}` : r.driverVehicleId ? `D:${r.driverVehicleId}` : null;
    if (!key) continue;
    const c = counts.get(key) ?? { lp: 0, absent: 0 };
    if (r.status === 'LATE_PRESENT') c.lp += 1;
    else c.absent += 1;
    counts.set(key, c);
  }
  return counts;
}

/**
 * The live rows for one category and month: regular days and OT from the
 * month's Work Distribution day-end entries, LP/Absent from Daily Attendance,
 * HR's Advance / Rental / Remarks from `adjustments`. Everyone active in the
 * category is listed (zero days included), plus anyone inactive who worked.
 */
export async function computeMusterRoll(month: string, category: MrCategory, adjustments: Record<string, Adjustment>): Promise<MrRow[]> {
  const range = monthRange(month);
  if (!range) return [];
  const counts = await attendanceCounts(range.from, range.to);
  const fullMonth = FULL_MONTH_CATEGORIES.includes(category) ? daysInMonth(month) : null;
  const inMonth = { distributionDate: { gte: range.from, lt: range.to } };

  if (category !== 'DRIVER') {
    const [workers, rows] = await Promise.all([
      prisma.worker.findMany({ orderBy: [{ order: 'asc' }, { name: 'asc' }] }),
      prisma.workDistributionWorker.findMany({
        // (transferStatus is null on ordinary rows — "not PENDING" alone would drop them in SQL)
        where: { workDistribution: inMonth, onLeave: false, OR: [{ transferStatus: null }, { transferStatus: { not: 'PENDING' } }] },
        select: { workerId: true, share: true, halfDay: true, otHours: true, otOddHours: true, wage: true, otNormalWage: true, otOddWage: true },
      }),
    ]);
    const days = new Map<string, { regular: number; otPay: number }>();
    const masterWage = new Map(workers.map((w) => [w.id, w.dailyWage]));
    for (const r of rows) {
      const d = days.get(r.workerId) ?? { regular: 0, otPay: 0 };
      d.regular += r.share * (r.halfDay ? 0.5 : 1);
      const { normal, odd } = otHoursSplit(r.otHours, r.otOddHours);
      if (normal || odd) {
        const rate = otRates({ wage: r.wage ?? masterWage.get(r.workerId) ?? null, otNormalWage: r.otNormalWage, otOddWage: r.otOddWage });
        d.otPay += normal * rate.normal + odd * rate.odd;
      }
      days.set(r.workerId, d);
    }
    return workers
      .filter((w) => workerCategory(w) === category && (w.active || days.has(w.id)))
      .map((w) => {
        const key = `W:${w.id}`;
        const d = days.get(w.id) ?? { regular: 0, otPay: 0 };
        const c = counts.get(key) ?? { lp: 0, absent: 0 };
        return finishRow(
          {
            key,
            name: w.name,
            accountNumber: w.accountNumber,
            cidNumber: w.cidNumber,
            tpn: w.tpn,
            designation: w.designation,
            regular: fullMonth ?? r2(d.regular),
            overtime: w.dailyWage ? r2(d.otPay / w.dailyWage) : 0,
            rate: w.dailyWage,
            lpCount: c.lp,
            absentCount: c.absent,
          },
          adjustments[key]
        );
      });
  }

  // Drivers / Operators: a day counts for every day they drove for a group
  // (8 h) or were named as labour in a group's Work Plan entry (its day-end
  // hours and OT).
  const [drivers, groups] = await Promise.all([
    prisma.driverVehicle.findMany({ orderBy: [{ order: 'asc' }, { driverName: 'asc' }] }),
    prisma.workDistributionGroup.findMany({
      where: { workDistribution: inMonth },
      select: {
        id: true,
        workDistribution: { select: { distributionDate: true } },
        drivers: { select: { driverVehicleId: true } },
        sourceEntry: { select: { manpowerLines: true } },
        workers: { select: { worker: { select: { name: true } } } },
      },
    }),
  ]);
  const planned = await plannedDriversByGroup(groups);
  // driverId → day → { hours, ot (no Normal/Odd split entered), normal, odd }
  type DriverDay = { hours: number; ot: number; normal: number; odd: number };
  const byDay = new Map<string, Map<string, DriverDay>>();
  const add = (driverId: string, day: string, hours: number, ot: number, otOdd: number | null = null) => {
    const m = byDay.get(driverId) ?? new Map<string, DriverDay>();
    const d = m.get(day) ?? { hours: 0, ot: 0, normal: 0, odd: 0 };
    d.hours = Math.min(REGULAR_DAY_HOURS, Math.max(d.hours, hours));
    if (otOdd == null) d.ot += ot;
    else {
      const s = otHoursSplit(ot, otOdd);
      d.normal += s.normal;
      d.odd += s.odd;
    }
    m.set(day, d);
    byDay.set(driverId, m);
  };
  for (const g of groups) {
    const day = g.workDistribution.distributionDate.toISOString().slice(0, 10);
    for (const d of g.drivers) add(d.driverVehicleId, day, REGULAR_DAY_HOURS, 0);
    for (const p of planned.get(g.id) ?? []) add(p.id, day, p.hours, p.otHours ?? 0, p.otOddHours);
  }
  return drivers
    .filter((d) => d.active || byDay.has(d.id))
    .map((d) => {
      const key = `D:${d.id}`;
      let regular = 0;
      let otPay = 0;
      const rate = otRates({ wage: d.dailyWage, otNormalWage: d.otNormalWage, otOddWage: d.otOddWage });
      for (const day of Array.from(byDay.get(d.id)?.values() ?? [])) {
        regular += day.hours / REGULAR_DAY_HOURS;
        const { normal, odd } = otHoursSplit(day.ot);
        otPay += (normal + day.normal) * rate.normal + (odd + day.odd) * rate.odd;
      }
      const c = counts.get(key) ?? { lp: 0, absent: 0 };
      return finishRow(
        {
          key,
          name: d.driverName,
          accountNumber: d.accountNumber,
          cidNumber: d.cidNumber,
          tpn: d.tpn,
          designation: d.vehicle ? `Driver/Operator (${d.vehicle})` : 'Driver/Operator',
          regular: fullMonth ?? r2(regular),
          overtime: d.dailyWage ? r2(otPay / d.dailyWage) : 0,
          rate: d.dailyWage,
          lpCount: c.lp,
          absentCount: c.absent,
        },
        adjustments[key]
      );
    });
}

// ---------------------------------------------------------------------------
// Who does what.
// ---------------------------------------------------------------------------
export const MR_PREPARER_NODE = 'HR & Admin Head (Support & Administrative)';
export const MR_VERIFIER_NODE = 'Project Engineer (Project Execution)';

export async function headOf(nodeName: string): Promise<string | null> {
  const node = await prisma.orgNode.findFirst({ where: { name: nodeName }, select: { id: true } });
  return node ? resolveNodeHeadUserId(node.id) : null;
}

export type MrAccess = {
  canView: boolean;
  canEdit: boolean; // fill Advance / Rental / Remarks / account details while a draft
  canPrepare: boolean;
  canVerify: boolean;
  canApprove: boolean;
};

/**
 * HR & Admin head prepares (and edits), the Project Engineer head verifies,
 * the Director approves. Admin can view and edit a draft but signs nothing.
 */
export async function musterRollAccess(user: { id: string; systemRole: string }): Promise<MrAccess> {
  const [preparer, verifier] = await Promise.all([headOf(MR_PREPARER_NODE), headOf(MR_VERIFIER_NODE)]);
  const isPreparer = preparer === user.id;
  const isVerifier = verifier === user.id;
  const isDirector = user.systemRole === 'DIRECTOR';
  const isAdmin = user.systemRole === 'ADMIN';
  // Access Control: Block removes muster rolls completely; Allow lets them view.
  const set = await overrideFor(user.id, 'musterRoll');
  if (set === false) return { canView: false, canEdit: false, canPrepare: false, canVerify: false, canApprove: false };
  return {
    canView: set === true || isPreparer || isVerifier || isDirector || isAdmin,
    canEdit: isPreparer || isAdmin,
    canPrepare: isPreparer,
    canVerify: isVerifier,
    canApprove: isDirector,
  };
}

// ---------------------------------------------------------------------------
// Amount in words — "Ngultrum Two Million Ninety Four Thousand Nine Hundred Two Only".
// ---------------------------------------------------------------------------
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function under1000(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : ''));
  } else if (n > 0) parts.push(ONES[n]);
  return parts.join(' ');
}
export function amountInWords(amount: number): string {
  const whole = Math.floor(Math.max(0, amount));
  const ch = Math.round((Math.max(0, amount) - whole) * 100);
  const scales: [number, string][] = [
    [1e9, 'Billion'],
    [1e6, 'Million'],
    [1e3, 'Thousand'],
  ];
  let n = whole;
  const parts: string[] = [];
  for (const [v, name] of scales) {
    if (n >= v) {
      parts.push(`${under1000(Math.floor(n / v))} ${name}`);
      n %= v;
    }
  }
  if (n > 0 || parts.length === 0) parts.push(under1000(n) || 'Zero');
  return `Ngultrum ${parts.join(' ')}${ch ? ` and Chhertum ${under1000(ch)}` : ''} Only`;
}
