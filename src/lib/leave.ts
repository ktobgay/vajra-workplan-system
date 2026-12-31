import { currentSite, prisma } from './prisma';
import { parseAttendanceDate, type AttendanceKind } from './dailyAttendance';
import { loadUnits, type UnitSubject } from './personUnit';
import { computePersonLeaveBalance, computeWorkerLeaveBalance, getServiceStatus, LEAVE_POLICY, LEAVE_TYPE_LABELS, WORKER_LEAVE } from './leavePolicy';

// The leave policy's types; Day leave / Long leave are the older names, still accepted.
export const LEAVE_TYPES = [...LEAVE_POLICY.map((p) => p.type), 'DAY_LEAVE', 'LONG_LEAVE'] as string[];

/**
 * Who has the WORKER_LEAVE types (Day / Long / Without Pay): MSW, OJT, foreign
 * workers and assistants, on VCSC-2 only. Same grouping as Daily Attendance,
 * where a designation of plain "MSW" counts as MSW whatever the category.
 */
export const hasWorkerLeave = (w: { category: string | null; designation: string } | null | undefined): boolean =>
  !!w && currentSite() === 'vcsc2' && (['MSW', 'OJT', 'FOREIGN', 'ASSISTANT'].includes(w.category ?? '') || w.designation.trim().toLowerCase() === 'msw');

const MAX_LEAVE_DAYS = 366;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A mistake in the request that the person can fix; `status` is the HTTP status to answer with. */
export class LeaveError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export const inclusiveDays = (from: Date, to: Date) => Math.max(1, Math.floor((to.getTime() - from.getTime()) / DAY_MS) + 1);

export function eachDay(from: Date, to: Date): Date[] {
  const days: Date[] = [];
  for (let t = from.getTime(); t <= to.getTime(); t += DAY_MS) days.push(new Date(t));
  return days;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * A drawn signature. It's printed on the leave form and can come from someone
 * who isn't signed in, so only a plain PNG data URL of sensible size passes.
 */
export const isSignature = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 700_000 && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(v);

export const leaveSubjectWhere = (kind: AttendanceKind, id: string) =>
  kind === 'USER' ? { userId: id } : kind === 'WORKER' ? { workerId: id } : { driverVehicleId: id };

/** One active person, with their unit and the head(s) in charge of them. */
export async function leavePerson(kind: AttendanceKind, id: string) {
  const units = await loadUnits();
  const found = (subject: UnitSubject, p: { name: string; eid: string | null; detail: string; phone: string | null; joining: Date | null; workerLeave?: boolean }) => ({
    kind,
    id,
    name: p.name,
    eid: p.eid,
    detail: p.detail,
    phone: p.phone,
    joiningDate: p.joining ? ymd(p.joining) : null,
    workerLeave: !!p.workerLeave,
    department: units.unitNames(subject),
    headIds: units.headsFor(subject),
  });
  if (kind === 'USER') {
    const u = await prisma.user.findUnique({ where: { id }, select: { name: true, eid: true, designation: true, active: true, phone: true, joiningDate: true } });
    return u?.active ? found({ kind, id }, { name: u.name, eid: u.eid, detail: u.designation ?? '', phone: u.phone, joining: u.joiningDate }) : null;
  }
  if (kind === 'WORKER') {
    const w = await prisma.worker.findUnique({ where: { id }, select: { name: true, eid: true, designation: true, category: true, active: true, orgNodeId: true, phone: true, joiningDate: true } });
    return w?.active ? found({ kind, designation: w.designation, orgNodeId: w.orgNodeId }, { name: w.name, eid: w.eid, detail: w.designation, phone: w.phone, joining: w.joiningDate, workerLeave: hasWorkerLeave(w) }) : null;
  }
  const d = await prisma.driverVehicle.findUnique({ where: { id }, select: { driverName: true, eid: true, vehicle: true, active: true, orgNodeId: true, phone: true, joiningDate: true } });
  return d?.active ? found({ kind, orgNodeId: d.orgNodeId }, { name: d.driverName, eid: d.eid, detail: d.vehicle ?? 'Driver', phone: d.phone, joining: d.joiningDate }) : null;
}

/**
 * Who this person's leave goes to: the head(s) of their unit. Only when nobody
 * heads it do they choose from everyone who can review leave.
 */
export async function leaveSupervisors(kind: AttendanceKind, id: string, headIds: string[]) {
  const users = await prisma.user.findMany({
    where: {
      active: true,
      ...(headIds.length > 0 ? { id: { in: headIds } } : { OR: [{ headOf: { some: {} } }, { systemRole: { in: ['ADMIN', 'DIRECTOR'] } }] }),
      ...(kind === 'USER' ? { NOT: { id } } : {}),
    },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, designation: true, systemRole: true, headOf: { select: { orgNode: { select: { name: true } } } } },
  });
  return users.map((u) => ({ id: u.id, name: u.name, designation: u.designation || u.systemRole, departments: u.headOf.map((h) => h.orgNode.name) }));
}

/**
 * Checks and saves a leave: from the no-login card page, or the office form on
 * the Leave page (management only; submittedById = who filled it in).
 */
export async function createLeave(kind: AttendanceKind, id: string, body: any, submittedById: string | null = null) {
  const leaveType = LEAVE_TYPES.find((t) => t === body?.leaveType);
  let emergencyOverride = body?.emergencyOverride === true;
  const overrideReason = text(body?.overrideReason, 500);
  const fromDate = parseAttendanceDate(body?.fromDate);
  const toDate = parseAttendanceDate(body?.toDate);
  const reason = text(body?.reason, 1000);
  if (!leaveType || !fromDate || !toDate || !reason) throw new LeaveError('Please fill leave type, dates and reason.');
  if (toDate < fromDate) throw new LeaveError('"To" date cannot be before "From" date.');
  const totalDays = inclusiveDays(fromDate, toDate);
  if (totalDays > MAX_LEAVE_DAYS) throw new LeaveError('A leave can’t be longer than a year.');
  if (body?.applicantSignature != null && !isSignature(body.applicantSignature)) {
    throw new LeaveError('The signature could not be read. Please sign again.');
  }

  const person = await leavePerson(kind, id);
  if (!person) throw new LeaveError('Employee not found, or marked inactive.', 404);

  if (person.workerLeave) {
    if (!WORKER_LEAVE.some((t) => t.type === leaveType)) throw new LeaveError('Please choose Day Leave, Long Leave or Leave Without Pay. If you don’t see them, refresh the page.');
    emergencyOverride = false; // no leave rule for them, so nothing to override
  }

  // Leave policy (first 6 months, Casual Leave first). An emergency can go
  // ahead anyway with a reason; GM/HRAD sees it flagged when deciding.
  if (emergencyOverride) {
    if (overrideReason.length < 5) throw new LeaveError('Please say what the emergency is.');
  } else if (!person.workerLeave) {
    const problem = await leavePolicyProblem(kind, id, person.name, person.joiningDate, leaveType, fromDate);
    if (problem) throw new LeaveError(problem);
  }

  // One head: it goes to them whatever the form says. Otherwise the person picks from the list.
  const options = await leaveSupervisors(kind, id, person.headIds);
  const supervisor = options.length === 1 ? options[0] : options.find((s) => s.id === body?.supervisorId);
  if (!supervisor) throw new LeaveError('Please choose your supervisor from the list.');

  const overlap = await prisma.leaveApplication.findFirst({
    where: {
      ...leaveSubjectWhere(kind, id),
      finalStatus: { not: 'NOT_APPROVED' },
      supervisorStatus: { not: 'NOT_RECOMMENDED' },
      fromDate: { lte: toDate },
      toDate: { gte: fromDate },
    },
    select: { fromDate: true, toDate: true, finalStatus: true },
  });
  if (overlap) {
    const state = overlap.finalStatus === 'APPROVED' ? 'approved' : 'waiting for approval';
    throw new LeaveError(`There is already a leave for ${ymd(overlap.fromDate)} to ${ymd(overlap.toDate)} (${state}).`, 409);
  }

  return prisma.leaveApplication.create({
    data: {
      serialNo: await nextLeaveSerialNo(),
      submittedById,
      subjectKind: kind,
      ...leaveSubjectWhere(kind, id),
      applicantName: person.name,
      applicantDetail: person.detail,
      applicantContact: text(body?.applicantContact, 60) || (person.phone ?? ''),
      department: person.department,
      leaveType,
      fromDate,
      toDate,
      totalDays,
      reason,
      applicantSignature: body?.applicantSignature ?? null,
      emergencyOverride,
      overrideReason: emergencyOverride ? overrideReason : null,
      supervisorId: supervisor.id,
      supervisorName: supervisor.name,
      supervisorDetail: supervisor.designation,
    },
  });
}

/** This year's leave balance for one person, as the policy counts it. */
export async function leaveBalanceFor(kind: AttendanceKind, id: string, joiningDate: string | null, dailyRate: number | null = null, ref = new Date()) {
  const yearStart = new Date(Date.UTC(ref.getUTCFullYear(), 0, 1));
  const [apps, att] = await Promise.all([
    prisma.leaveApplication.findMany({
      where: { ...leaveSubjectWhere(kind, id), fromDate: { gte: yearStart } },
      select: { leaveType: true, totalDays: true, approvedDays: true, finalStatus: true, supervisorStatus: true, fromDate: true, toDate: true, approvedFromDate: true, approvedToDate: true },
    }),
    prisma.dailyAttendance.findMany({ where: { ...leaveSubjectWhere(kind, id), date: { gte: yearStart }, status: 'LEAVE' }, select: { date: true } }),
  ]);
  const attended = att.map((a) => ymd(a.date));
  const worker = kind === 'WORKER' ? await prisma.worker.findUnique({ where: { id }, select: { category: true, designation: true } }) : null;
  return hasWorkerLeave(worker) ? computeWorkerLeaveBalance(joiningDate, apps, ref, attended) : computePersonLeaveBalance(joiningDate, apps, dailyRate, ref, attended);
}

/**
 * Why the leave policy doesn't allow this leave, or null if it does:
 * - first 6 months (observation + probation): Leave Without Pay only;
 * - after that, Casual Leave is used up before Earned Leave or Leave Without Pay.
 * No joining date on file = no check (the date can be added in Master Data).
 */
export async function leavePolicyProblem(kind: AttendanceKind, id: string, name: string, joiningDate: string | null, leaveType: string, fromDate: Date) {
  const svc = getServiceStatus(joiningDate, fromDate);
  if ((svc.phase === 'OBSERVATION' || svc.phase === 'PROBATION') && leaveType !== 'LEAVE_WITHOUT_PAY') {
    return `${name} is in the ${svc.phaseLabel} (until ${svc.probationEndDate}). Only Leave Without Pay can be taken in the first 6 months, unless it is an emergency.`;
  }
  if (svc.phase === 'CONFIRMED' && ['EARNED_LEAVE', 'LONG_LEAVE', 'LEAVE_WITHOUT_PAY'].includes(leaveType)) {
    const bal = await leaveBalanceFor(kind, id, joiningDate, null, fromDate);
    // Casual Leave waiting for approval counts as taken.
    const casualLeft = bal.casualRemaining - (bal.rows.find((r) => r.type === 'CASUAL_LEAVE')?.pending ?? 0);
    if (casualLeft >= 1) {
      return `Casual Leave must be used first: ${name} still has ${casualLeft} day(s) of Casual Leave this year. Choose Casual Leave instead of ${LEAVE_TYPE_LABELS[leaveType] ?? leaveType}.`;
    }
  }
  return null;
}

/**
 * The next leave serial number for this year, e.g. VIPL/LV/2026-0007. Taken from the
 * highest one so far (not a count), so a deleted leave never makes a number repeat.
 */
export async function nextLeaveSerialNo(on: Date = new Date()) {
  const prefix = `VIPL/LV/${on.getUTCFullYear()}-`;
  const last = await prisma.leaveApplication.findFirst({ where: { serialNo: { startsWith: prefix } }, orderBy: { serialNo: 'desc' }, select: { serialNo: true } });
  const n = last?.serialNo ? Number(last.serialNo.slice(prefix.length)) || 0 : 0;
  return prefix + String(n + 1).padStart(4, '0');
}
