import { prisma } from './prisma';
import { parseAttendanceDate, type AttendanceKind } from './dailyAttendance';
import { loadUnits, type UnitSubject } from './personUnit';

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

/** One active person, with their unit and the head(s) in charge of them. */
export async function leavePerson(kind: AttendanceKind, id: string) {
  const units = await loadUnits();
  const found = (subject: UnitSubject, p: { name: string; eid: string | null; detail: string; phone: string | null }) => ({
    kind,
    id,
    ...p,
    department: units.unitNames(subject),
    headIds: units.headsFor(subject),
  });
  if (kind === 'USER') {
    const u = await prisma.user.findUnique({ where: { id }, select: { name: true, eid: true, designation: true, active: true, phone: true } });
    return u?.active ? found({ kind, id }, { name: u.name, eid: u.eid, detail: u.designation ?? '', phone: u.phone }) : null;
  }
  if (kind === 'WORKER') {
    const w = await prisma.worker.findUnique({ where: { id }, select: { name: true, eid: true, designation: true, active: true, orgNodeId: true, phone: true } });
    return w?.active ? found({ kind, designation: w.designation, orgNodeId: w.orgNodeId }, { name: w.name, eid: w.eid, detail: w.designation, phone: w.phone }) : null;
  }
  const d = await prisma.driverVehicle.findUnique({ where: { id }, select: { driverName: true, eid: true, vehicle: true, active: true, orgNodeId: true, phone: true } });
  return d?.active ? found({ kind, orgNodeId: d.orgNodeId }, { name: d.driverName, eid: d.eid, detail: d.vehicle ?? 'Driver', phone: d.phone }) : null;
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

/** Checks and saves a leave the person applied for themselves, from the no-login page. */
export async function createLeave(kind: AttendanceKind, id: string, body: any) {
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
      supervisorId: supervisor.id,
      supervisorName: supervisor.name,
      supervisorDetail: supervisor.designation,
    },
  });
}
