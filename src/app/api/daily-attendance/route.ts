import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { getSodGroupForDate } from '@/lib/sod';
import { attendanceRoster, attendanceRows, parseAttendanceDate, subjectKey } from '@/lib/dailyAttendance';
import { saveDailyAttendance } from '@/lib/dailyAttendanceSave';
import { can, isAdminOrDirectorRole } from '@/lib/access';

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

  // Card details (blood group, emergency contact) are only for those who print cards.
  const role = (session.user as any).role;
  const canCards = await can(session.user as any, 'attendanceCards', isAdminOrDirectorRole(role));

  return NextResponse.json({
    site: currentSite(), // goes into the ID-card QR codes
    date: dateStr,
    canMark: true, // anyone signed in — every change is logged below
    sods: group?.members.map((m) => m.user.name) ?? [],
    sections: sections.map((s) => ({
      ...s,
      people: s.people.map((p) => {
        // Pay never goes to this page.
        const { dailyRate, ...shown } = p;
        void dailyRate;
        const row = rows.get(subjectKey(p.kind, p.id))?.get(dateStr!);
        return {
          ...shown,
          bloodGroup: canCards ? p.bloodGroup : null,
          emergencyContact: canCards ? p.emergencyContact : null,
          documentsUrl: canCards ? p.documentsUrl : null,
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
      reason: l.reason ?? null,
      at: l.changedAt,
    })),
  });
}

/**
 * Body: { date, entries: [{ kind: 'WORKER'|'DRIVER'|'USER', id, status }] }.
 * Any signed-in user may save; status null/'' clears it back to blank.
 * See saveDailyAttendance for what else a change updates.
 */
export async function PUT(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = (session.user as any).id as string;

  const body = await req.json();
  const date = parseAttendanceDate(body.date);
  if (!date || !Array.isArray(body.entries)) return NextResponse.json({ error: 'date and entries are required' }, { status: 400 });

  // Changing someone from Leave back to Present / LP needs a reason (kept in the log).
  const dayKey = date.toISOString().slice(0, 10);
  const current = await attendanceRows(date, new Date(date.getTime() + DAY_MS));
  for (const e of body.entries) {
    if (!e?.kind || !e?.id) continue;
    const was = current.get(subjectKey(e.kind, String(e.id)))?.get(dayKey)?.status;
    if (was === 'LEAVE' && (e.status === 'PRESENT' || e.status === 'LATE_PRESENT' || e.status === 'HALF_DAY') && !(typeof e.reason === 'string' && e.reason.trim())) {
      return NextResponse.json({ error: 'Give a reason when changing Leave to Present.' }, { status: 400 });
    }
  }
  await saveDailyAttendance(date, body.entries, userId);
  return NextResponse.json({ ok: true });
}
