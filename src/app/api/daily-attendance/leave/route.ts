import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { attendanceRoster, parseAttendanceDate, type AttendanceKind } from '@/lib/dailyAttendance';
import { computePersonLeaveBalance, computeWorkerLeaveBalance, type PersonLeaveBalance } from '@/lib/leavePolicy';
import { saveDailyAttendance } from '@/lib/dailyAttendanceSave';
import { createLeave, eachDay, hasWorkerLeave, inclusiveDays, leaveBalanceFor, LeaveError, leavePerson, leaveSupervisors } from '@/lib/leave';
import { loadUnits, type UnitSubject } from '@/lib/personUnit';
import { can, isAdminOrDirectorRole } from '@/lib/access';

async function currentUser() {
  const session = await getServerSession(authOptions);
  const me = session?.user as { id?: string; role?: string; name?: string } | undefined;
  if (!me?.id) return null;
  const isAdminOrDirector = await can(me, 'leaveFinal', isAdminOrDirectorRole(me.role));
  // Everyone's leave and balances: final approvers, plus Access Control's "See all leave".
  const canViewAll = isAdminOrDirector || (await can(me, 'leaveViewAll', isAdminOrDirectorRole(me.role)));
  return { id: me.id, name: me.name ?? '', isAdminOrDirector, canViewAll, role: me.role };
}
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * Admin/Director see every leave. Everyone else sees only the ones they are
 * the supervisor for, the ones they filled in, and their own.
 */
export async function GET(req: NextRequest) {
  const me = await currentUser();
  if (!me) return fail('Unauthorized', 401);

  // Counts for the sidebar badge.
  if (req.nextUrl.searchParams.get('alerts') === '1') {
    const [supPending, finalPending] = await Promise.all([
      prisma.leaveApplication.count({
        where: { supervisorStatus: 'PENDING', finalStatus: 'PENDING', ...(me.isAdminOrDirector ? {} : { supervisorId: me.id }) },
      }),
      me.isAdminOrDirector ? prisma.leaveApplication.count({ where: { finalStatus: 'PENDING', supervisorStatus: { not: 'PENDING' } } }) : 0,
    ]);
    return NextResponse.json({ pendingForMe: supPending + finalPending, supPending, finalPending });
  }

  // Office leave form (management only): who it can be for, and that person's supervisor and balance.
  const formFor = req.nextUrl.searchParams.get('form');
  if (formFor !== null) return officeFormInfo(me, formFor || me.id);

  const [leaves, units] = await Promise.all([
    prisma.leaveApplication.findMany({
      where: me.canViewAll ? {} : { OR: [{ supervisorId: me.id }, { submittedById: me.id }, { userId: me.id }] },
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: {
        submittedBy: { select: { id: true, name: true } },
        supervisor: { select: { id: true, name: true, designation: true, signatureMime: true, signatureUrl: true } },
        finalBy: { select: { id: true, name: true, designation: true, signatureMime: true, signatureUrl: true } },
        user: { select: { eid: true } },
      },
    }),
    loadUnits(),
  ]);

  const ids = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];
  const [workers, drivers] = await Promise.all([
    prisma.worker.findMany({ where: { id: { in: ids(leaves.map((l) => l.workerId)) } }, select: { id: true, eid: true, designation: true, orgNodeId: true } }),
    prisma.driverVehicle.findMany({ where: { id: { in: ids(leaves.map((l) => l.driverVehicleId)) } }, select: { id: true, eid: true, orgNodeId: true } }),
  ]);
  const workerById = new Map(workers.map((w) => [w.id, w]));
  const { people, balances } = await leaveBalances(me, leaves);
  const driverById = new Map(drivers.map((d) => [d.id, d]));

  return NextResponse.json({
    leaves: leaves.map(({ user, ...lv }) => {
      const worker = workerById.get(lv.workerId ?? '');
      const driver = driverById.get(lv.driverVehicleId ?? '');
      const subject: UnitSubject | null = worker
        ? { kind: 'WORKER', designation: worker.designation, orgNodeId: worker.orgNodeId }
        : driver
          ? { kind: 'DRIVER', orgNodeId: driver.orgNodeId }
          : lv.userId
            ? { kind: 'USER', id: lv.userId }
            : null;
      return {
        ...lv,
        eid: (worker ?? driver ?? user)?.eid ?? null,
        department: (subject && units.unitNames(subject)) || lv.department,
        // Their unit and everything above it, so picking a division also finds its units.
        unitIds: subject ? units.withAncestors(units.unitIds(subject)) : [],
      };
    }),
    departments: units.tree(),
    people,
    balances,
    me: {
      id: me.id,
      name: me.name,
      isAdminOrDirector: me.isAdminOrDirector,
      canViewAll: me.canViewAll,
      // Access Control "Edit joining dates": normally Admin, Director and unit heads.
      canEditJoining: await can(me, 'joiningDates', async () => isAdminOrDirectorRole(me.role) || (await prisma.orgNodeHead.count({ where: { userId: me.id } })) > 0),
    },
  });
}

/**
 * This year's leave balance (leave policy) for everyone the viewer may see:
 * all staff for those who see all leave, otherwise themselves and the people
 * whose leave is in their list. The pay-based encashment only for final approvers.
 */
async function leaveBalances(
  me: { id: string; isAdminOrDirector: boolean; canViewAll: boolean },
  leaves: { subjectKind: string; userId: string | null; workerId: string | null; driverVehicleId: string | null }[]
) {
  const key = (kind: string, id: string | null) => `${kind}:${id}`;
  const subjectOf = (l: { subjectKind: string; userId: string | null; workerId: string | null; driverVehicleId: string | null }) =>
    key(l.subjectKind, l.userId ?? l.workerId ?? l.driverVehicleId);
  const wanted = new Set([key('USER', me.id), ...leaves.map(subjectOf)]);
  const roster = (await attendanceRoster()).flatMap((sec) => sec.people.map((p) => ({ ...p, section: sec.title })));
  const shown = roster.filter((p) => me.canViewAll || wanted.has(key(p.kind, p.id)));

  const yearStart = new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
  const [apps, att, workers] = await Promise.all([
    prisma.leaveApplication.findMany({
      where: { fromDate: { gte: yearStart } },
      select: { subjectKind: true, userId: true, workerId: true, driverVehicleId: true, leaveType: true, totalDays: true, approvedDays: true, finalStatus: true, supervisorStatus: true, fromDate: true, toDate: true, approvedFromDate: true, approvedToDate: true },
    }),
    prisma.dailyAttendance.findMany({ where: { date: { gte: yearStart }, status: 'LEAVE' }, select: { date: true, userId: true, workerId: true, driverVehicleId: true } }),
    prisma.worker.findMany({ select: { id: true, category: true, designation: true } }),
  ]);
  const appsBy = new Map<string, typeof apps>();
  for (const a of apps) appsBy.set(subjectOf(a), [...(appsBy.get(subjectOf(a)) ?? []), a]);
  const attBy = new Map<string, string[]>();
  for (const a of att) {
    const k = a.userId ? key('USER', a.userId) : a.workerId ? key('WORKER', a.workerId) : key('DRIVER', a.driverVehicleId);
    attBy.set(k, [...(attBy.get(k) ?? []), a.date.toISOString().slice(0, 10)]);
  }

  const onWorkerLeave = new Set(workers.filter(hasWorkerLeave).map((w) => key('WORKER', w.id)));
  const balances: Record<string, PersonLeaveBalance> = {};
  for (const p of shown) {
    const k = key(p.kind, p.id);
    balances[k] = onWorkerLeave.has(k)
      ? computeWorkerLeaveBalance(p.joiningDate, appsBy.get(k) ?? [], new Date(), attBy.get(k) ?? [])
      : computePersonLeaveBalance(p.joiningDate, appsBy.get(k) ?? [], me.isAdminOrDirector ? p.dailyRate : null, new Date(), attBy.get(k) ?? []);
  }
  return {
    people: shown.map((p) => ({ key: key(p.kind, p.id), kind: p.kind, id: p.id, name: p.name, eid: p.eid, detail: p.detail, department: p.department || p.section })),
    balances,
  };
}

async function officeFormInfo(me: { id: string; canViewAll: boolean }, userId: string) {
  if (userId !== me.id && !me.canViewAll) return fail('You can only apply for your own leave.', 403);
  const person = await leavePerson('USER', userId);
  if (!person) return fail('That person was not found, or is inactive.', 404);
  const [supervisors, balance, users] = await Promise.all([
    leaveSupervisors('USER', userId, person.headIds),
    leaveBalanceFor('USER', userId, person.joiningDate),
    me.canViewAll
      ? prisma.user.findMany({ where: { active: true, isManagement: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, eid: true, designation: true } })
      : [],
  ]);
  const { dailyRate, encashmentAmount, ...policy } = balance;
  void dailyRate;
  void encashmentAmount;
  return NextResponse.json({
    person: { id: userId, name: person.name, eid: person.eid, detail: person.detail, department: person.department, phone: person.phone },
    supervisors,
    policy,
    users,
  });
}

/**
 * Office leave form: management (people with logins) only. Each person applies
 * for themselves; those who see all leave can also fill it in for another.
 * Workers and drivers apply with their ID card instead.
 */
export async function POST(req: NextRequest) {
  const me = await currentUser();
  if (!me) return fail('Unauthorized', 401);
  const body = await req.json().catch(() => null);
  const userId = typeof body?.userId === 'string' && body.userId ? body.userId : me.id;
  if (userId !== me.id && !me.canViewAll) return fail('You can only apply for your own leave.', 403);
  try {
    const leave = await createLeave('USER', userId, body, me.id);
    return NextResponse.json({ ok: true, serialNo: leave.serialNo }, { status: 201 });
  } catch (e) {
    if (e instanceof LeaveError) return fail(e.message, e.status);
    throw e;
  }
}

/**
 * Two steps, in order: the chosen supervisor reviews (Admin/Director can do it
 * for them), then Admin/Director decides. A decided leave can't be changed.
 * Either step may approve fewer days, within the dates asked for.
 */
export async function PATCH(req: NextRequest) {
  const me = await currentUser();
  if (!me) return fail('Unauthorized', 401);
  const body = await req.json().catch(() => null);
  const existing = typeof body?.id === 'string' ? await prisma.leaveApplication.findUnique({ where: { id: body.id } }) : null;
  if (!existing) return fail('Leave application not found', 404);
  if (existing.finalStatus !== 'PENDING') return fail('This leave has already been decided.', 409);

  const note = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 1000) || null : null);
  const from = parseAttendanceDate(body.approvedFromDate) ?? existing.approvedFromDate ?? existing.fromDate;
  const to = parseAttendanceDate(body.approvedToDate) ?? existing.approvedToDate ?? existing.toDate;
  const datesError =
    to < from
      ? 'Approved "To" date cannot be before the "From" date.'
      : from < existing.fromDate || to > existing.toDate
        ? 'The approved dates must be within the dates that were asked for.'
        : null;

  if (body.action === 'supervisor_review') {
    if (!me.isAdminOrDirector && existing.supervisorId !== me.id) {
      return fail('Only the chosen supervisor, Admin or Director can review this leave.', 403);
    }
    if (existing.supervisorStatus !== 'PENDING') return fail('The supervisor has already reviewed this leave.', 409);
    const ok = body.supervisorStatus === 'RECOMMENDED';
    if (!ok && body.supervisorStatus !== 'NOT_RECOMMENDED') return fail('Invalid supervisorStatus', 400);
    if (ok && datesError) return fail(datesError, 400);
    const days = ok ? inclusiveDays(from, to) : 0;
    const reviewer = await prisma.user.findUnique({ where: { id: me.id }, select: { name: true, designation: true } });
    await prisma.leaveApplication.update({
      where: { id: existing.id },
      data: {
        // Whoever actually reviewed it is who the printed form names.
        supervisorId: me.id,
        supervisorName: reviewer?.name ?? existing.supervisorName,
        supervisorDetail: reviewer?.designation ?? '',
        supervisorStatus: !ok ? 'NOT_RECOMMENDED' : days < existing.totalDays ? 'PARTIALLY_RECOMMENDED' : 'RECOMMENDED',
        supervisorNote: note(body.supervisorNote),
        supervisorActionAt: new Date(),
        approvedFromDate: ok ? from : null,
        approvedToDate: ok ? to : null,
        approvedDays: days,
      },
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'final_decision') {
    if (!me.isAdminOrDirector) return fail('Only Admin or Director (GM/HRAD) can give final approval.', 403);
    if (existing.supervisorStatus === 'PENDING') return fail('The supervisor has to review this leave first.', 409);
    const approved = body.finalStatus === 'APPROVED';
    if (!approved && body.finalStatus !== 'NOT_APPROVED') return fail('Invalid finalStatus', 400);
    if (approved && datesError) return fail(datesError, 400);

    if (approved) {
      // Attendance first: if this fails the leave is still pending and can be
      // approved again. It also updates the draft plans, as marking by hand does.
      const kind = existing.subjectKind as AttendanceKind;
      const subjectId = existing.userId ?? existing.workerId ?? existing.driverVehicleId;
      if (!subjectId) return fail('This employee no longer exists.', 409);
      for (const day of eachDay(from, to)) await saveDailyAttendance(day, [{ kind, id: subjectId, status: 'LEAVE' }], me.id);
      if (existing.leaveType === 'LONG_LEAVE' && kind === 'WORKER') {
        await prisma.worker.updateMany({ where: { id: subjectId }, data: { longLeaveFrom: from, longLeaveTo: to } });
      }
    }
    await prisma.leaveApplication.update({
      where: { id: existing.id },
      data: {
        finalStatus: approved ? 'APPROVED' : 'NOT_APPROVED',
        finalById: me.id,
        finalJustification: note(body.finalJustification),
        finalActionAt: new Date(),
        approvedFromDate: approved ? from : null,
        approvedToDate: approved ? to : null,
        approvedDays: approved ? inclusiveDays(from, to) : 0,
      },
    });
    return NextResponse.json({ ok: true });
  }
  return fail('Unhandled action', 400);
}

/** Cancel a leave that hasn't been decided yet. */
export async function DELETE(req: NextRequest) {
  const me = await currentUser();
  if (!me) return fail('Unauthorized', 401);
  const id = req.nextUrl.searchParams.get('id')?.trim();
  const existing = id ? await prisma.leaveApplication.findUnique({ where: { id } }) : null;
  if (!existing) return fail('Leave application not found', 404);
  if (existing.finalStatus !== 'PENDING') return fail('Only pending leave applications can be cancelled.', 400);
  if (!me.isAdminOrDirector && ![existing.submittedById, existing.supervisorId].includes(me.id)) {
    return fail('Not allowed to cancel this leave.', 403);
  }
  await prisma.leaveApplication.delete({ where: { id: existing.id } });
  return NextResponse.json({ ok: true });
}
