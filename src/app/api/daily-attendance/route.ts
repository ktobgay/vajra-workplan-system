import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSodOnDate, getSodGroupForDate } from '@/lib/sod';
import { parseAttendanceDate } from '@/lib/dailyAttendance';
import { isOnLongLeave } from '@/lib/longLeave';

const STATUSES = ['PRESENT', 'ABSENT', 'LEAVE'] as const;

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = (session.user as any).id as string;

  const date = parseAttendanceDate(new URL(req.url).searchParams.get('date'));
  if (!date) return NextResponse.json({ error: 'date (YYYY-MM-DD) is required' }, { status: 400 });

  const [rows, workers, drivers, users, group, canMark] = await Promise.all([
    prisma.dailyAttendance.findMany({ where: { date } }),
    prisma.worker.findMany({ where: { active: true }, orderBy: [{ order: 'asc' }, { name: 'asc' }] }),
    prisma.driverVehicle.findMany({ where: { active: true }, orderBy: { order: 'asc' } }),
    prisma.user.findMany({ where: { active: true }, orderBy: { name: 'asc' } }),
    getSodGroupForDate(date),
    isSodOnDate(userId, date),
  ]);

  const byWorker = new Map(rows.filter((r) => r.workerId).map((r) => [r.workerId!, r.status]));
  const byDriver = new Map(rows.filter((r) => r.driverVehicleId).map((r) => [r.driverVehicleId!, r.status]));
  const byUser = new Map(rows.filter((r) => r.userId).map((r) => [r.userId!, r.status]));
  const st = (s?: string) => (s === 'ABSENT' || s === 'LEAVE' ? s : 'PRESENT');

  const workerRow = (w: (typeof workers)[number]) => ({
    id: w.id,
    name: w.name,
    detail: w.designation,
    longLeave: isOnLongLeave(w, date),
    status: st(byWorker.get(w.id)),
  });

  return NextResponse.json({
    date: new URL(req.url).searchParams.get('date'),
    canMark,
    sods: group?.members.map((m) => m.user.name) ?? [],
    management: users.map((u) => ({ id: u.id, name: u.name, detail: u.designation, longLeave: false, status: st(byUser.get(u.id)) })),
    technicians: workers.filter((w) => w.category === 'TECHNICIAN').map(workerRow),
    msw: workers.filter((w) => w.category === 'MSW').map(workerRow),
    ojt: workers.filter((w) => w.category === 'OJT').map(workerRow),
    otherWorkers: workers.filter((w) => !w.category).map(workerRow),
    drivers: drivers.map((d) => ({
      id: d.id,
      name: d.driverName,
      detail: [d.vehicle, d.vehicleNumberPlate].filter(Boolean).join(' · ') || null,
      longLeave: false,
      status: st(byDriver.get(d.id)),
    })),
  });
}

/** Body: { date, entries: [{ kind: 'WORKER'|'DRIVER'|'USER', id, status }] } — only that day's SOD may save. */
export async function PUT(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = (session.user as any).id as string;

  const body = await req.json();
  const date = parseAttendanceDate(body.date);
  if (!date || !Array.isArray(body.entries)) return NextResponse.json({ error: 'date and entries are required' }, { status: 400 });
  if (!(await isSodOnDate(userId, date))) {
    return NextResponse.json({ error: 'Only that day’s Supervisor on Duty can take attendance.' }, { status: 403 });
  }

  const ops: any[] = [];
  const userStatuses: { id: string; status: (typeof STATUSES)[number] }[] = [];
  for (const e of body.entries) {
    if (!STATUSES.includes(e?.status) || !e?.id) continue;
    const field = e.kind === 'WORKER' ? 'workerId' : e.kind === 'DRIVER' ? 'driverVehicleId' : e.kind === 'USER' ? 'userId' : null;
    if (!field) continue;
    ops.push(
      prisma.dailyAttendance.upsert({
        where: { [`date_${field}`]: { date, [field]: e.id } } as any,
        create: { date, status: e.status, [field]: e.id, markedById: userId },
        update: { status: e.status, markedById: userId },
      })
    );
    if (field === 'userId') userStatuses.push({ id: e.id, status: e.status });
  }
  // Management is also on that day's Work Plan attendee list — keep the two in step
  // while the plan is still a draft.
  for (const u of userStatuses) {
    ops.push(
      prisma.attendee.updateMany({
        where: { userId: u.id, workPlan: { meetingDate: date, status: 'DRAFT' } },
        data: { status: u.status },
      })
    );
  }
  await prisma.$transaction(ops);
  return NextResponse.json({ ok: true });
}
