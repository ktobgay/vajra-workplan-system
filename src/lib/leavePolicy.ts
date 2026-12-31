export type PolicyLeaveType =
  | 'EARNED_LEAVE'
  | 'CASUAL_LEAVE'
  | 'MATERNITY_LEAVE'
  | 'BEREAVEMENT_LEAVE'
  | 'PATERNITY_LEAVE'
  | 'MEDICAL_LEAVE'
  | 'LEAVE_WITHOUT_PAY';

export type AnyLeaveType = PolicyLeaveType | 'DAY_LEAVE' | 'LONG_LEAVE';

export type ServicePhase = 'OBSERVATION' | 'PROBATION' | 'CONFIRMED' | 'UNKNOWN';

export type LeavePolicyDef = {
  type: PolicyLeaveType;
  label: string;
  entitlementLabel: string;
  annualCap: number | null; // null = As Approved (LWP)
  monthlyAccrual: number | null;
  condition: string;
  paid: boolean;
};

export const LEAVE_POLICY: LeavePolicyDef[] = [
  {
    type: 'EARNED_LEAVE',
    label: 'Earned Leave',
    entitlementLabel: '30 Days / Year',
    annualCap: 30,
    monthlyAccrual: 2.5,
    condition: 'Accrues 2.5 days monthly; includes Sundays and off days',
    paid: true,
  },
  {
    type: 'CASUAL_LEAVE',
    label: 'Casual Leave',
    entitlementLabel: '10 Days / Year',
    annualCap: 10,
    monthlyAccrual: null,
    condition: '10 Days / Year · Need to take 5 days at once',
    paid: true,
  },
  {
    type: 'MATERNITY_LEAVE',
    label: 'Maternity Leave',
    entitlementLabel: '90 Days',
    annualCap: 90,
    monthlyAccrual: null,
    condition: 'Continuous calendar period including off days',
    paid: true,
  },
  {
    type: 'BEREAVEMENT_LEAVE',
    label: 'Bereavement Leave',
    entitlementLabel: '21 Days',
    annualCap: 21,
    monthlyAccrual: null,
    condition: 'Includes Sundays during bereavement period',
    paid: true,
  },
  {
    type: 'PATERNITY_LEAVE',
    label: 'Paternity Leave',
    entitlementLabel: '10 Days',
    annualCap: 10,
    monthlyAccrual: null,
    condition: 'Includes off days',
    paid: true,
  },
  {
    type: 'MEDICAL_LEAVE',
    label: 'Medical Leave',
    entitlementLabel: '5 Days',
    annualCap: 5,
    monthlyAccrual: null,
    condition: 'Requires health worker recommendation; includes off days',
    paid: true,
  },
  {
    type: 'LEAVE_WITHOUT_PAY',
    label: 'Leave Without Pay',
    entitlementLabel: 'As Approved',
    annualCap: null,
    monthlyAccrual: null,
    condition: 'Applies once all allocated paid leave is exhausted (or during Observation/Probation)',
    paid: false,
  },
];

/**
 * MSW, OJT, foreign workers and assistants (VCSC-2) have these three instead of
 * LEAVE_POLICY: no limit on days, and no first-6-months or Casual-first rule.
 */
export type WorkerLeaveType = 'DAY_LEAVE' | 'LONG_LEAVE' | 'LEAVE_WITHOUT_PAY';
export const WORKER_LEAVE: { type: WorkerLeaveType; label: string; entitlementLabel: string; condition: string }[] = [
  { type: 'DAY_LEAVE', label: 'Day Leave', entitlementLabel: 'No limit', condition: 'No limit on days' },
  { type: 'LONG_LEAVE', label: 'Long Leave', entitlementLabel: 'No limit', condition: 'No limit on days' },
  { type: 'LEAVE_WITHOUT_PAY', label: 'Leave Without Pay', entitlementLabel: 'No limit', condition: 'No limit on days' },
];

/** A leave type's name; `workerLeave` = the person is on the WORKER_LEAVE types. */
export const leaveTypeLabel = (type: string, workerLeave = false): string =>
  (workerLeave && WORKER_LEAVE.find((t) => t.type === type)?.label) || LEAVE_TYPE_LABELS[type] || type;

export const LEAVE_TYPE_LABELS: Record<string, string> = {
  EARNED_LEAVE: 'Earned Leave',
  CASUAL_LEAVE: 'Casual Leave',
  MATERNITY_LEAVE: 'Maternity Leave',
  BEREAVEMENT_LEAVE: 'Bereavement Leave',
  PATERNITY_LEAVE: 'Paternity Leave',
  MEDICAL_LEAVE: 'Medical Leave',
  LEAVE_WITHOUT_PAY: 'Leave Without Pay (LWP)',
  DAY_LEAVE: 'Day Leave (Casual)',
  LONG_LEAVE: 'Long Leave (Earned)',
};

export function normalizePolicyType(raw: string): PolicyLeaveType {
  if (raw === 'DAY_LEAVE') return 'CASUAL_LEAVE';
  if (raw === 'LONG_LEAVE') return 'EARNED_LEAVE';
  if (LEAVE_POLICY.some((p) => p.type === raw)) return raw as PolicyLeaveType;
  return 'CASUAL_LEAVE';
}

export function addMonthsUtc(d: Date, months: number): Date {
  const res = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, d.getUTCDate()));
  return res;
}

export function fullMonthsBetween(start: Date, end: Date): number {
  if (end.getTime() < start.getTime()) return 0;
  let months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + (end.getUTCMonth() - start.getUTCMonth());
  if (end.getUTCDate() < start.getUTCDate()) months -= 1;
  return Math.max(0, months);
}

export function getServiceStatus(joiningDateIso: string | null | undefined, refDate = new Date()) {
  if (!joiningDateIso) {
    return {
      phase: 'UNKNOWN' as ServicePhase,
      phaseLabel: 'Joining Date Not Set',
      monthsServed: 0,
      eligibleForPaidLeave: false,
      probationEndDate: null as string | null,
      observationEndDate: null as string | null,
    };
  }
  const jDate = new Date(`${joiningDateIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(jDate.getTime())) {
    return {
      phase: 'UNKNOWN' as ServicePhase,
      phaseLabel: 'Joining Date Not Set',
      monthsServed: 0,
      eligibleForPaidLeave: false,
      probationEndDate: null as string | null,
      observationEndDate: null as string | null,
    };
  }

  const monthsServed = fullMonthsBetween(jDate, refDate);
  const obsEnd = addMonthsUtc(jDate, 3);
  const probEnd = addMonthsUtc(jDate, 6);

  let phase: ServicePhase = 'CONFIRMED';
  let phaseLabel = 'Confirmed (6+ Months)';
  if (refDate.getTime() < obsEnd.getTime()) {
    phase = 'OBSERVATION';
    phaseLabel = 'Observation Period (0–3 Months)';
  } else if (refDate.getTime() < probEnd.getTime()) {
    phase = 'PROBATION';
    phaseLabel = 'Probation Period (3–6 Months)';
  }

  return {
    phase,
    phaseLabel,
    monthsServed,
    eligibleForPaidLeave: phase === 'CONFIRMED',
    observationEndDate: obsEnd.toISOString().slice(0, 10),
    probationEndDate: probEnd.toISOString().slice(0, 10),
  };
}

export type LeaveBalanceRow = {
  type: AnyLeaveType;
  label: string;
  entitlementLabel: string;
  annualCap: number | null;
  accrued: number | null;
  used: number;
  pending: number;
  remaining: number | null;
  condition: string;
  paid: boolean;
};

export type PersonLeaveBalance = {
  /** On the WORKER_LEAVE types: days used only, nothing is "left". */
  workerLeave: boolean;
  joiningDate: string | null;
  phase: ServicePhase;
  phaseLabel: string;
  monthsServed: number;
  observationEndDate: string | null;
  probationEndDate: string | null;
  eligibleForPaidLeave: boolean;
  rows: LeaveBalanceRow[];
  totalPaidUsed: number;
  totalLwpUsed: number;
  dailyRate: number | null;
  earnedLeaveRemaining: number;
  casualRemaining: number;
  encashmentAmount: number;
};

type BalanceApplication = {
  leaveType: string;
  totalDays: number;
  approvedDays: number | null;
  finalStatus: string;
  supervisorStatus: string;
  fromDate: string | Date;
  toDate?: string | Date | null;
  approvedFromDate?: string | Date | null;
  approvedToDate?: string | Date | null;
};

/** Every day of an approved leave, as YYYY-MM-DD. */
function approvedDatesOf(app: BalanceApplication): string[] {
  const out: string[] = [];
  const sRaw = app.approvedFromDate || app.fromDate;
  const eRaw = app.approvedToDate || app.toDate || sRaw;
  const cur = new Date(sRaw instanceof Date ? sRaw.getTime() : `${String(sRaw).slice(0, 10)}T00:00:00Z`);
  const end = new Date(eRaw instanceof Date ? eRaw.getTime() : `${String(eRaw).slice(0, 10)}T00:00:00Z`);
  while (!Number.isNaN(cur.getTime()) && cur.getTime() <= end.getTime()) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/**
 * Days of leave this year for someone on the WORKER_LEAVE types. A leave day
 * marked only in Daily Attendance counts as Day Leave. Leave taken earlier under
 * one of the other types keeps its own row, so nothing taken disappears.
 */
export function computeWorkerLeaveBalance(joiningDateIso: string | null | undefined, applications: BalanceApplication[], refDate = new Date(), attendanceLeaveDates: string[] = []): PersonLeaveBalance {
  const svc = getServiceStatus(joiningDateIso, refDate);
  const year = refDate.getUTCFullYear();
  const used: Record<string, number> = {};
  const pending: Record<string, number> = {};
  const covered = new Set<string>();
  for (const app of applications) {
    if (new Date(app.fromDate).getUTCFullYear() !== year) continue;
    const days = app.approvedDays ?? app.totalDays;
    if (app.finalStatus === 'APPROVED') {
      used[app.leaveType] = (used[app.leaveType] ?? 0) + days;
      approvedDatesOf(app).forEach((d) => covered.add(d));
    } else if (app.finalStatus === 'PENDING' && app.supervisorStatus !== 'NOT_RECOMMENDED') {
      pending[app.leaveType] = (pending[app.leaveType] ?? 0) + days;
    }
  }
  for (const d of attendanceLeaveDates) {
    if (!d || Number(d.slice(0, 4)) !== year || covered.has(d)) continue;
    covered.add(d);
    used.DAY_LEAVE = (used.DAY_LEAVE ?? 0) + 1;
  }
  const earlier = LEAVE_POLICY.filter((p) => !WORKER_LEAVE.some((t) => t.type === p.type) && (used[p.type] || pending[p.type]));
  const rows: LeaveBalanceRow[] = [...WORKER_LEAVE, ...earlier.map((p) => ({ type: p.type, label: p.label, entitlementLabel: '', condition: 'Applied for before the leave types changed' }))].map((t) => ({
    ...t,
    annualCap: null,
    accrued: null,
    used: used[t.type] ?? 0,
    pending: pending[t.type] ?? 0,
    remaining: null,
    paid: false,
  }));
  return {
    workerLeave: true,
    joiningDate: joiningDateIso ? joiningDateIso.slice(0, 10) : null,
    phase: svc.phase,
    phaseLabel: svc.phaseLabel,
    monthsServed: svc.monthsServed,
    observationEndDate: svc.observationEndDate,
    probationEndDate: svc.probationEndDate,
    eligibleForPaidLeave: false,
    rows,
    totalPaidUsed: 0,
    totalLwpUsed: used.LEAVE_WITHOUT_PAY ?? 0,
    dailyRate: null,
    earnedLeaveRemaining: 0,
    casualRemaining: 0,
    encashmentAmount: 0,
  };
}

/** "Day Leave 3d, Long Leave 0d, …": what someone on the WORKER_LEAVE types has used this year. */
export const workerLeaveUsed = (bal: Pick<PersonLeaveBalance, 'rows'>): string => bal.rows.map((r) => `${r.label} ${r.used}d`).join(' · ');

export function computePersonLeaveBalance(
  joiningDateIso: string | null | undefined,
  applications: BalanceApplication[],
  dailyRate: number | null = null,
  refDate = new Date(),
  attendanceLeaveDates: string[] = []
): PersonLeaveBalance {
  const svc = getServiceStatus(joiningDateIso, refDate);
  const currentYear = refDate.getUTCFullYear();
  const yearStart = new Date(Date.UTC(currentYear, 0, 1));

  // Eligible accrual months in the current calendar year (for EL & CL)
  let accrualMonthsThisYear = 0;
  if (svc.phase === 'CONFIRMED' && svc.probationEndDate) {
    const probEnd = new Date(`${svc.probationEndDate}T00:00:00Z`);
    const accrualStart = probEnd.getTime() > yearStart.getTime() ? probEnd : yearStart;
    // Count current month as 1 if already past start date, up to 12
    accrualMonthsThisYear = Math.min(12, fullMonthsBetween(accrualStart, refDate) + 1);
  }

  const usedMap: Record<PolicyLeaveType, number> = {
    EARNED_LEAVE: 0,
    CASUAL_LEAVE: 0,
    MATERNITY_LEAVE: 0,
    BEREAVEMENT_LEAVE: 0,
    PATERNITY_LEAVE: 0,
    MEDICAL_LEAVE: 0,
    LEAVE_WITHOUT_PAY: 0,
  };
  const pendingMap: Record<PolicyLeaveType, number> = { ...usedMap };

  const approvedDateSet = new Set<string>();
  for (const app of applications) {
    const fDate = app.fromDate instanceof Date ? app.fromDate : new Date(app.fromDate);
    if (fDate.getUTCFullYear() !== currentYear) continue;
    const pType = normalizePolicyType(app.leaveType);
    if (app.finalStatus === 'APPROVED') {
      usedMap[pType] += app.approvedDays ?? app.totalDays;
      approvedDatesOf(app).forEach((d) => approvedDateSet.add(d));
    } else if (app.finalStatus === 'PENDING' && app.supervisorStatus !== 'NOT_RECOMMENDED') {
      pendingMap[pType] += app.approvedDays ?? app.totalDays;
    }
  }

  // Sync DailyAttendance LEAVE days not already covered by an approved LeaveApplication
  const elAccruedForYear = svc.eligibleForPaidLeave ? Number(Math.min(30, accrualMonthsThisYear * 2.5).toFixed(1)) : 0;
  for (const dIso of attendanceLeaveDates) {
    if (!dIso || Number(dIso.slice(0, 4)) !== currentYear) continue;
    if (approvedDateSet.has(dIso)) continue;
    approvedDateSet.add(dIso);
    if (svc.eligibleForPaidLeave) {
      if (usedMap.CASUAL_LEAVE < 10) {
        usedMap.CASUAL_LEAVE += 1;
      } else if (usedMap.EARNED_LEAVE < elAccruedForYear) {
        usedMap.EARNED_LEAVE += 1;
      } else {
        usedMap.LEAVE_WITHOUT_PAY += 1;
      }
    } else {
      usedMap.LEAVE_WITHOUT_PAY += 1;
    }
  }

  const rows: LeaveBalanceRow[] = LEAVE_POLICY.map((def) => {
    const used = usedMap[def.type];
    const pending = pendingMap[def.type];

    let accrued: number | null = def.annualCap;
    if (def.type === 'EARNED_LEAVE') {
      accrued = svc.eligibleForPaidLeave ? Number(Math.min(30, accrualMonthsThisYear * 2.5).toFixed(1)) : 0;
    } else if (def.paid && !svc.eligibleForPaidLeave) {
      accrued = 0;
    }

    const remaining = accrued === null ? null : Number(Math.max(0, accrued - used).toFixed(2));
    return {
      type: def.type,
      label: def.label,
      entitlementLabel: def.entitlementLabel,
      annualCap: def.annualCap,
      accrued,
      used,
      pending,
      remaining,
      condition: def.condition,
      paid: def.paid,
    };
  });

  const totalPaidUsed = rows.filter((r) => r.paid).reduce((s, r) => s + r.used, 0);
  const totalLwpUsed = usedMap.LEAVE_WITHOUT_PAY;
  const earnedLeaveRemaining = rows.find((r) => r.type === 'EARNED_LEAVE')?.remaining ?? 0;
  const casualRemaining = rows.find((r) => r.type === 'CASUAL_LEAVE')?.remaining ?? 0;
  const encashmentAmount =
    dailyRate && dailyRate > 0 && earnedLeaveRemaining > 0
      ? Math.round(earnedLeaveRemaining * dailyRate)
      : 0;

  return {
    workerLeave: false,
    joiningDate: joiningDateIso ? joiningDateIso.slice(0, 10) : null,
    phase: svc.phase,
    phaseLabel: svc.phaseLabel,
    monthsServed: svc.monthsServed,
    observationEndDate: svc.observationEndDate,
    probationEndDate: svc.probationEndDate,
    eligibleForPaidLeave: svc.eligibleForPaidLeave,
    rows,
    totalPaidUsed,
    totalLwpUsed,
    dailyRate,
    earnedLeaveRemaining,
    casualRemaining,
    encashmentAmount,
  };
}
