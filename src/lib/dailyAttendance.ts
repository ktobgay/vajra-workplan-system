import { prisma } from '@/lib/prisma';
import { isOnLongLeave } from '@/lib/longLeave';
import { ensureWorkerEids } from '@/lib/eid';
import { loadUnits } from '@/lib/personUnit';

/** Parses "YYYY-MM-DD" into that calendar day's UTC midnight (how dates are stored app-wide); null if malformed. */
export function parseAttendanceDate(s: string | null | undefined): Date | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ---------------------------------------------------------------------------
// Statuses. Blank (no row) = not known yet. LP = Late Present (worked).
// Absent = not at work (counts as away, like Leave / Tour). Half Day = worked
// half the day: 4 regular hours instead of 8 (see dailyAttendanceSave).
// ---------------------------------------------------------------------------
export const DAILY_STATUSES = ['PRESENT', 'LEAVE', 'LATE_PRESENT', 'HALF_DAY', 'ON_TOUR', 'ABSENT'] as const;
export type DailyStatus = (typeof DAILY_STATUSES)[number];

export const STATUS_LABEL: Record<DailyStatus, string> = {
  PRESENT: 'Present',
  LEAVE: 'Leave',
  LATE_PRESENT: 'LP',
  HALF_DAY: 'Half Day',
  ON_TOUR: 'Tour',
  ABSENT: 'Absent',
};
export const STATUS_CODE: Record<DailyStatus, string> = { PRESENT: 'P', LEAVE: 'L', LATE_PRESENT: 'LP', HALF_DAY: 'HD', ON_TOUR: 'T', ABSENT: 'A' };
/** Days worked that a status counts for (Half Day = ½). */
export const DAY_VALUE: Record<DailyStatus, number> = { PRESENT: 1, LATE_PRESENT: 1, HALF_DAY: 0.5, LEAVE: 0, ON_TOUR: 0, ABSENT: 0 };

/** Workers marked Half Day on `date`: their regular hours that day are 4, not 8. */
export async function isHalfDay(workerId: string, date: Date) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  return (await prisma.dailyAttendance.count({ where: { date: day, workerId, status: 'HALF_DAY' as any } })) > 0;
}
export async function halfDayWorkerIds(date: Date) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const rows = await prisma.dailyAttendance.findMany({ where: { date: day, workerId: { not: null }, status: 'HALF_DAY' as any }, select: { workerId: true } });
  return new Set(rows.map((r) => r.workerId!));
}

/** Not at site that day: marked on leave in Work Distribution and can't be dispatched. */
export const AWAY_STATUSES: DailyStatus[] = ['LEAVE', 'ON_TOUR', 'ABSENT'];
export const isAway = (s: string | null | undefined) => !!s && (AWAY_STATUSES as string[]).includes(s);

/** Ids of workers and drivers who are away (Leave / Tour / Absent) that day — they can't be dispatched. */
export async function unavailableForDate(date: Date) {
  const rows = await prisma.dailyAttendance.findMany({
    where: { date, status: { in: AWAY_STATUSES as any } },
    select: { workerId: true, driverVehicleId: true },
  });
  return {
    workerIds: new Set(rows.map((r) => r.workerId).filter((x): x is string => !!x)),
    driverIds: new Set(rows.map((r) => r.driverVehicleId).filter((x): x is string => !!x)),
  };
}

// ---------------------------------------------------------------------------
// The roster: who is listed, in which section, in what order.
// ---------------------------------------------------------------------------
export type AttendanceKind = 'USER' | 'WORKER' | 'DRIVER';
export type SectionKey = 'management' | 'technicians' | 'drivers' | 'mswGeneral' | 'msw' | 'assistants' | 'foreign' | 'ojt' | 'otherWorkers';
export type RosterPerson = {
  kind: AttendanceKind;
  id: string;
  name: string;
  eid: string | null;
  joiningDate: string | null; // YYYY-MM-DD, for the leave policy
  dailyRate: number | null; // Nu./day, for leave encashment
  detail: string;
  department: string;
  bloodGroup: string | null;
  emergencyContact: string | null;
  documentsUrl: string | null;
  longLeave: boolean;
};
export type RosterSection = { key: SectionKey; title: string; kind: AttendanceKind; people: RosterPerson[] };

const SECTION_TITLES: Record<SectionKey, string> = {
  management: 'Management',
  technicians: 'Technicians',
  drivers: 'Drivers / Operators',
  mswGeneral: 'MSW General',
  msw: 'MSW',
  assistants: 'Assistants',
  foreign: 'Foreign Workers',
  ojt: 'OJT',
  otherWorkers: 'Other Workers',
};

/** Same designation together: designations in the order they first appear, people keep their own order within. */
function groupByDetail(people: RosterPerson[]): RosterPerson[] {
  const order = new Map<string, number>();
  for (const p of people) {
    const k = p.detail.trim().toLowerCase();
    if (!order.has(k)) order.set(k, order.size);
  }
  return people
    .map((p, i) => ({ p, i, k: order.get(p.detail.trim().toLowerCase())! }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((x) => x.p);
}

/** Everyone on the attendance roster on `day`, by section. Empty OJT / Other sections are left out. */
export async function attendanceRoster(day: Date = new Date()): Promise<RosterSection[]> {
  await ensureWorkerEids();
  const [users, workers, drivers, units] = await Promise.all([
    // Management master data only — a login made just for system access isn't on the roster.
    prisma.user.findMany({
      where: { active: true, isManagement: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        eid: true,
        joiningDate: true,
        salaryPerDay: true,
        designation: true,
        bloodGroup: true,
        emergencyContact: true,
        documentsUrl: true,
      },
    }),
    prisma.worker.findMany({
      where: { active: true },
      orderBy: [{ order: 'asc' }, { name: 'asc' }],
    }),
    prisma.driverVehicle.findMany({
      where: { active: true },
      orderBy: { order: 'asc' },
    }),
    loadUnits(),
  ]);

  const buckets: Record<SectionKey, RosterPerson[]> = {
    management: [],
    technicians: [],
    drivers: [],
    mswGeneral: [],
    msw: [],
    assistants: [],
    foreign: [],
    ojt: [],
    otherWorkers: [],
  };
  for (const u of users) {
    buckets.management.push({
      kind: 'USER',
      id: u.id,
      name: u.name,
      eid: u.eid,
      joiningDate: u.joiningDate ? u.joiningDate.toISOString().slice(0, 10) : null,
      dailyRate: u.salaryPerDay ?? null,
      detail: u.designation || '',
      department: units.unitNames({ kind: 'USER', id: u.id }) || 'Management',
      bloodGroup: u.bloodGroup ?? null,
      emergencyContact: u.emergencyContact ?? null,
      documentsUrl: u.documentsUrl ?? null,
      longLeave: false,
    });
  }
  for (const w of workers) {
    // "MSW General" = workers whose designation is MSW itself.
    const secKey: SectionKey =
      w.category === 'FOREIGN'
        ? 'foreign'
        : w.category === 'ASSISTANT'
          ? 'assistants'
          : w.designation.trim().toLowerCase() === 'msw'
            ? 'mswGeneral'
            : w.category === 'TECHNICIAN'
              ? 'technicians'
              : w.category === 'MSW'
                ? 'msw'
                : w.category === 'OJT'
                  ? 'ojt'
                  : 'otherWorkers';
    const person: RosterPerson = {
      kind: 'WORKER',
      id: w.id,
      name: w.name,
      eid: w.eid,
      joiningDate: w.joiningDate ? w.joiningDate.toISOString().slice(0, 10) : null,
      dailyRate: w.dailyWage ?? null,
      detail: w.designation || '',
      department: units.unitNames({ kind: 'WORKER', designation: w.designation, orgNodeId: w.orgNodeId }) || SECTION_TITLES[secKey],
      bloodGroup: w.bloodGroup ?? null,
      emergencyContact: w.emergencyContact ?? null,
      documentsUrl: w.documentsUrl ?? null,
      longLeave: isOnLongLeave(w, day),
    };
    buckets[secKey].push(person);
  }
  for (const d of drivers) {
    buckets.drivers.push({
      kind: 'DRIVER',
      id: d.id,
      name: d.driverName,
      eid: d.eid,
      joiningDate: d.joiningDate ? d.joiningDate.toISOString().slice(0, 10) : null,
      dailyRate: d.dailyWage ?? null,
      detail: [d.vehicle, d.vehicleNumberPlate].filter(Boolean).join(' · '),
      department: units.unitNames({ kind: 'DRIVER', orgNodeId: d.orgNodeId }) || SECTION_TITLES.drivers,
      bloodGroup: d.bloodGroup ?? null,
      emergencyContact: d.emergencyContact ?? null,
      documentsUrl: d.documentsUrl ?? null,
      longLeave: false,
    });
  }

  const keys: SectionKey[] = ['management', 'technicians', 'drivers', 'mswGeneral', 'msw', 'assistants', 'foreign', 'ojt', 'otherWorkers'];
  return keys
    .filter((k) => buckets[k].length > 0 || !['assistants', 'foreign', 'ojt', 'otherWorkers'].includes(k))
    .map((k) => ({
      key: k,
      title: SECTION_TITLES[k],
      kind: k === 'management' ? 'USER' : k === 'drivers' ? 'DRIVER' : 'WORKER',
      // Drivers keep Master Data order (their detail is the vehicle, not a designation).
      people: k === 'drivers' ? buckets[k] : groupByDetail(buckets[k]),
    }));
}

export const subjectKey = (kind: AttendanceKind, id: string) => `${kind}:${id}`;

/** Attendance rows for a date range, keyed "KIND:id" → day (YYYY-MM-DD) → row. */
export async function attendanceRows(from: Date, toExclusive: Date) {
  const rows = await prisma.dailyAttendance.findMany({
    where: { date: { gte: from, lt: toExclusive } },
    include: { markedBy: { select: { name: true } } },
  });
  const map = new Map<string, Map<string, (typeof rows)[number]>>();
  for (const r of rows) {
    const key = r.workerId ? subjectKey('WORKER', r.workerId) : r.driverVehicleId ? subjectKey('DRIVER', r.driverVehicleId) : subjectKey('USER', r.userId!);
    if (!map.has(key)) map.set(key, new Map());
    map.get(key)!.set(r.date.toISOString().slice(0, 10), r);
  }
  return map;
}
