import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getSodGroupForDate } from '@/lib/sod';
import {
  DAILY_STATUSES,
  attendanceRoster,
  attendanceRows,
  isAway,
  parseAttendanceDate,
  subjectKey,
  type AttendanceKind,
} from '@/lib/dailyAttendance';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The day's roster by section, each person's status (null = blank) with who marked it, and the change history. */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dateStr = new URL(req.url).searchParams.get('date');
  const date = parseAttendanceDate(dateStr);
  if (!date) return NextResponse.json({ error: 'date (YYYY-MM-DD) is required' }, { status: 400 });

  const [sections, rows, group, logs] = await Promise.all([
    attendanceRoster(date),
    attendanceRows(date, new Date(date.getTime() + DAY_MS)),
    getSodGroupForDate(date),
    prisma.dailyAttendanceLog.findMany({
      where: { date },
      orderBy: { changedAt: 'desc' },
      take: 300,
      include: { changedBy: { select: { name: true } } },
    }),
  ]);

  return NextResponse.json({
    date: dateStr,
    canMark: true, // anyone signed in — every change is logged below
    sods: group?.members.map((m) => m.user.name) ?? [],
    sections: sections.map((s) => ({
      ...s,
      people: s.people.map((p) => {
        const row = rows.get(subjectKey(p.kind, p.id))?.get(dateStr!);
        return {
          ...p,
          status: row?.status ?? null,
          markedBy: row?.markedBy.name ?? null,
          markedAt: row?.updatedAt ?? null,
        };
      }),
    })),
    history: logs.map((l) => ({
      id: l.id,
      kind: l.kind,
      name: l.subjectName,
      from: l.fromStatus,
      to: l.toStatus,
      by: l.changedBy.name,
      at: l.changedAt,
    })),
  });
}

/**
 * Body: { date, entries: [{ kind: 'WORKER'|'DRIVER'|'USER', id, status }] }.
 * Any signed-in user may save; status null/'' clears it back to blank.
 * Leave / Tour also marks the worker on leave in that day's draft Work
 * Distribution (Present / LP takes them off leave again).
 */
export async function PUT(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = (session.user as any).id as string;

  const body = await req.json();
  const date = parseAttendanceDate(body.date);
  if (!date || !Array.isArray(body.entries)) return NextResponse.json({ error: 'date and entries are required' }, { status: 400 });

  type Entry = { kind: AttendanceKind; id: string; field: 'workerId' | 'driverVehicleId' | 'userId'; status: string | null };
  const entries: Entry[] = [];
  for (const e of body.entries) {
    const field = e?.kind === 'WORKER' ? 'workerId' : e?.kind === 'DRIVER' ? 'driverVehicleId' : e?.kind === 'USER' ? 'userId' : null;
    if (!field || !e?.id) continue;
    const status = e.status === null || e.status === '' ? null : e.status;
    if (status !== null && !(DAILY_STATUSES as readonly string[]).includes(status)) continue;
    entries.push({ kind: e.kind, id: String(e.id), field, status });
  }
  if (entries.length === 0) return NextResponse.json({ ok: true });

  // Current state + names, for the audit log.
  const ids = (k: AttendanceKind) => entries.filter((e) => e.kind === k).map((e) => e.id);
  const [existing, users, workers, drivers] = await Promise.all([
    prisma.dailyAttendance.findMany({
      where: {
        date,
        OR: [{ userId: { in: ids('USER') } }, { workerId: { in: ids('WORKER') } }, { driverVehicleId: { in: ids('DRIVER') } }],
      },
    }),
    prisma.user.findMany({ where: { id: { in: ids('USER') } }, select: { id: true, name: true } }),
    prisma.worker.findMany({ where: { id: { in: ids('WORKER') } }, select: { id: true, name: true } }),
    prisma.driverVehicle.findMany({ where: { id: { in: ids('DRIVER') } }, select: { id: true, driverName: true } }),
  ]);
  const names = new Map<string, string>([
    ...users.map((u) => [subjectKey('USER', u.id), u.name] as [string, string]),
    ...workers.map((w) => [subjectKey('WORKER', w.id), w.name] as [string, string]),
    ...drivers.map((d) => [subjectKey('DRIVER', d.id), d.driverName] as [string, string]),
  ]);
  const current = new Map<string, string>();
  for (const r of existing) {
    const key = r.workerId ? subjectKey('WORKER', r.workerId) : r.driverVehicleId ? subjectKey('DRIVER', r.driverVehicleId) : subjectKey('USER', r.userId!);
    current.set(key, r.status);
  }

  const ops: any[] = [];
  for (const e of entries) {
    const key = subjectKey(e.kind, e.id);
    if (!names.has(key)) continue;
    const from = current.get(key) ?? null;
    if (from === e.status) continue; // no change — nothing to save or log
    const where = { [`date_${e.field}`]: { date, [e.field]: e.id } } as any;
    if (e.status === null) {
      ops.push(prisma.dailyAttendance.delete({ where }));
    } else {
      ops.push(
        prisma.dailyAttendance.upsert({
          where,
          create: { date, status: e.status as any, [e.field]: e.id, markedById: userId },
          update: { status: e.status as any, markedById: userId },
        })
      );
    }
    ops.push(
      prisma.dailyAttendanceLog.create({
        data: { date, kind: e.kind, subjectId: e.id, subjectName: names.get(key)!, fromStatus: from, toStatus: e.status, changedById: userId },
      })
    );

    // Management also sits on a Work Plan attendee list. A plan is made the
    // day before the work it covers, so today's attendance is on the plan
    // dated tomorrow — keep that draft in step (no LP there: counts as Present).
    if (e.kind === 'USER' && e.status) {
      ops.push(
        prisma.attendee.updateMany({
          where: { userId: e.id, workPlan: { meetingDate: new Date(date.getTime() + DAY_MS), status: 'DRAFT' } },
          data: { status: (e.status === 'LATE_PRESENT' ? 'PRESENT' : e.status) as any },
        })
      );
    }
    // Work Distribution: Leave / Tour → on leave; Present / LP → back on duty.
    // Blank leaves whatever the head set there.
    if (e.kind === 'WORKER' && e.status) {
      ops.push(
        prisma.workDistributionWorker.updateMany({
          where: { workerId: e.id, workDistribution: { distributionDate: { gte: date, lt: new Date(date.getTime() + DAY_MS) }, status: 'DRAFT' } },
          data: { onLeave: isAway(e.status) },
        })
      );
    }
  }
  if (ops.length) await prisma.$transaction(ops);
  return NextResponse.json({ ok: true });
}
