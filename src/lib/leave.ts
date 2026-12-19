import { prisma } from './prisma';
import { parseAttendanceDate, type AttendanceKind } from './dailyAttendance';

export const LEAVE_TYPES = ['DAY_LEAVE', 'LONG_LEAVE', 'LEAVE_WITHOUT_PAY'] as const;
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

/** One active person, with their unit and that unit's first head. */
export async function leavePerson(kind: AttendanceKind, id: string) {
  const unit = { select: { name: true, heads: { select: { userId: true }, take: 1 } } };
  if (kind === 'USER') {
    const u = await prisma.user.findUnique({
      where: { id },
      select: { name: true, eid: true, designation: true, active: true, headOf: { select: { orgNode: { select: { name: true } } }, take: 1 } },
    });
    return u?.active
      ? { kind, id, name: u.name, eid: u.eid, detail: u.designation ?? '', department: u.headOf[0]?.orgNode.name ?? 'Management', headUserId: null }
      : null;
  }
  if (kind === 'WORKER') {
    const w = await prisma.worker.findUnique({ where: { id }, select: { name: true, eid: true, designation: true, active: true, orgNode: unit } });
    return w?.active
      ? { kind, id, name: w.name, eid: w.eid, detail: w.designation, department: w.orgNode?.name ?? '', headUserId: w.orgNode?.heads[0]?.userId ?? null }
      : null;
  }
  const d = await prisma.driverVehicle.findUnique({ where: { id }, select: { driverName: true, eid: true, vehicle: true, active: true, orgNode: unit } });
  return d?.active
    ? { kind, id, name: d.driverName, eid: d.eid, detail: d.vehicle ?? 'Driver', department: d.orgNode?.name ?? '', headUserId: d.orgNode?.heads[0]?.userId ?? null }
    : null;
}

/** Who a leave can be sent to: unit heads, plus Admin and Director. */
export async function leaveSupervisors() {
  const users = await prisma.user.findMany({
    where: { active: true, OR: [{ headOf: { some: {} } }, { systemRole: { in: ['ADMIN', 'DIRECTOR'] } }] },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, designation: true, systemRole: true, headOf: { select: { orgNode: { select: { name: true } } } } },
  });
  return users.map((u) => ({ id: u.id, name: u.name, designation: u.designation || u.systemRole, departments: u.headOf.map((h) => h.orgNode.name) }));
}

/**
 * Checks and saves a new leave application. `submittedById` is null when the
 * person applied themselves from the no-login page.
 */
export async function createLeave(kind: AttendanceKind, id: string, body: any, submittedById: string | null) {
  const leaveType = LEAVE_TYPES.find((t) => t === body?.leaveType);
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

  const supervisorId = text(body?.supervisorId, 60) || person.headUserId;
  if (!supervisorId) throw new LeaveError('Please choose a supervisor.');
  const supervisor = (await leaveSupervisors()).find((s) => s.id === supervisorId);
  if (!supervisor) throw new LeaveError('That supervisor can’t review leave. Please choose another.');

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

  const filledByColleague = submittedById != null && !!body?.filledByColleague;
  return prisma.leaveApplication.create({
    data: {
      subjectKind: kind,
      ...leaveSubjectWhere(kind, id),
      applicantName: person.name,
      applicantDetail: person.detail,
      applicantContact: text(body?.applicantContact, 60),
      department: person.department,
      leaveType,
      fromDate,
      toDate,
      totalDays,
      reason,
      applicantSignature: body?.applicantSignature ?? null,
      filledByColleague,
      colleagueName: filledByColleague ? text(body?.colleagueName, 100) || null : null,
      colleagueContact: filledByColleague ? text(body?.colleagueContact, 60) || null : null,
      submittedById,
      supervisorId: supervisor.id,
      supervisorName: supervisor.name,
      supervisorDetail: supervisor.designation,
    },
  });
}
