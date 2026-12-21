import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { STATUS_LABEL, type AttendanceKind, type DailyStatus } from '@/lib/dailyAttendance';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 });

  const me = session.user as any;
  const isAdminOrDirector = await can(me, 'leaveFinal', isAdminOrDirectorRole(me.role));
  const { searchParams } = new URL(req.url);
  const kind = searchParams.get('kind') as AttendanceKind | null;
  const id = searchParams.get('id');
  if (!kind || !id || !['USER', 'WORKER', 'DRIVER'].includes(kind)) {
    return NextResponse.json({ error: 'Valid kind and id are required.' }, { status: 400 });
  }

  const field = kind === 'USER' ? 'userId' : kind === 'WORKER' ? 'workerId' : 'driverVehicleId';

  const [person, records, logs] = await Promise.all([
    kind === 'USER'
      ? prisma.user
          .findUnique({ where: { id }, select: { id: true, name: true, eid: true, designation: true, active: true } })
          .then((u) => u && { id: u.id, name: u.name, eid: u.eid, detail: u.designation || '', active: u.active })
      : kind === 'WORKER'
        ? prisma.worker
            .findUnique({
              where: { id },
              select: { id: true, name: true, eid: true, designation: true, active: true, orgNode: { select: { name: true } } },
            })
            .then((w) => w && { id: w.id, name: w.name, eid: w.eid, detail: [w.designation, w.orgNode?.name].filter(Boolean).join(' · '), active: w.active })
        : prisma.driverVehicle
            .findUnique({
              where: { id },
              select: { id: true, driverName: true, eid: true, vehicle: true, vehicleNumberPlate: true, active: true },
            })
            .then((d) => d && { id: d.id, name: d.driverName, eid: d.eid, detail: [d.vehicle, d.vehicleNumberPlate].filter(Boolean).join(' · '), active: d.active }),
    prisma.dailyAttendance.findMany({
      where: { [field]: id },
      include: { markedBy: { select: { name: true } } },
      orderBy: { date: 'desc' },
    }),
    prisma.dailyAttendanceLog.findMany({
      where: { kind, subjectId: id },
      include: { changedBy: { select: { name: true } } },
      orderBy: { changedAt: 'desc' },
      take: 300,
    }),
  ]);

  if (!person) return NextResponse.json({ error: 'Employee not found.' }, { status: 404 });

  const summary = { PRESENT: 0, LATE_PRESENT: 0, LEAVE: 0, ON_TOUR: 0, ABSENT: 0 };
  for (const r of records) {
    if (r.status in summary) summary[r.status as keyof typeof summary]++;
  }

  const leaveWhere =
    kind === 'USER'
      ? { userId: id }
      : kind === 'WORKER'
        ? { workerId: id }
        : { driverVehicleId: id };

  const [leaves] = await Promise.all([
    prisma.leaveApplication.findMany({
      where: leaveWhere,
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        supervisor: { select: { name: true } },
        finalBy: { select: { name: true } },
      },
    }),
  ]);

  return NextResponse.json({
    person,
    kind,
    summary,
    leaves: leaves.map((lv) => ({
      id: lv.id,
      leaveType: lv.leaveType,
      fromDate: lv.fromDate.toISOString().slice(0, 10),
      toDate: lv.toDate.toISOString().slice(0, 10),
      totalDays: lv.totalDays,
      approvedFromDate: lv.approvedFromDate ? lv.approvedFromDate.toISOString().slice(0, 10) : null,
      approvedToDate: lv.approvedToDate ? lv.approvedToDate.toISOString().slice(0, 10) : null,
      approvedDays: lv.approvedDays,
      // Why someone took leave is only for those who decide on it, and themselves.
      reason: isAdminOrDirector || [lv.supervisorId, lv.submittedById, lv.userId].includes(me.id) ? lv.reason : '—',
      supervisorName: lv.supervisor?.name || lv.supervisorName || '—',
      supervisorStatus: lv.supervisorStatus,
      finalStatus: lv.finalStatus,
      finalByName: lv.finalBy?.name || null,
      createdAt: lv.createdAt.toISOString(),
    })),
    records: records.map((r) => ({
      id: r.id,
      date: r.date.toISOString().slice(0, 10),
      status: r.status,
      statusLabel: STATUS_LABEL[r.status as DailyStatus] ?? r.status,
      markedBy: r.markedBy.name,
      updatedAt: r.updatedAt.toISOString(),
    })),
    logs: logs.map((l) => ({
      id: l.id,
      date: l.date.toISOString().slice(0, 10),
      fromStatus: l.fromStatus,
      toStatus: l.toStatus,
      changedBy: l.changedBy.name,
      changedAt: l.changedAt.toISOString(),
    })),
  });
}

