import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { currentAttendeeStatus } from '@/lib/attendance';
import type { DailyStatus } from '@/lib/dailyAttendance';
import type { ExportPerson } from '@/lib/dailyAttendanceExport';
import { attendanceExportResponse } from '@/lib/attendanceExportResponse';
import { can, isAdminOrDirectorRole } from '@/lib/access';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Monthly register of Work Plan attendees as a styled Excel or PDF
 * (`?month=YYYY-MM&format=xlsx|pdf`). Admin-only, like the Attendance page.
 *
 * A Work Plan is made the day before the work it covers, and its attendee
 * list is that day's (the meeting day's) attendance — so the plan dated D+1
 * gives attendance for day D.
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await can(session.user as any, 'attendanceLog', role === 'ADMIN'))) return NextResponse.json({ error: 'Only Admin can export attendance.' }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const match = /^(\d{4})-(\d{2})$/.exec(searchParams.get('month') ?? '');
  if (!match) return NextResponse.json({ error: 'month is required, as YYYY-MM' }, { status: 400 });
  const format = searchParams.get('format') === 'pdf' ? 'pdf' : 'xlsx';
  const year = Number(match[1]);
  const month = Number(match[2]);

  const dates: Date[] = [];
  for (let d = new Date(Date.UTC(year, month - 1, 1)); d.getUTCMonth() === month - 1; d = new Date(d.getTime() + DAY_MS)) dates.push(d);
  const first = dates[0];
  const end = new Date(dates[dates.length - 1].getTime() + DAY_MS);

  // Plans dated one day later than the attendance days.
  const plans = await prisma.workPlan.findMany({
    where: { meetingDate: { gte: new Date(first.getTime() + DAY_MS), lt: new Date(end.getTime() + DAY_MS) } },
    orderBy: { meetingDate: 'asc' },
    select: {
      meetingDate: true,
      attendees: {
        orderBy: { order: 'asc' },
        select: { name: true, designation: true, status: true, userId: true, user: { select: { name: true, eid: true, designation: true } } },
      },
    },
  });

  type Row = { name: string; eid: string | null; detail: string; guest: boolean; byDay: Map<number, DailyStatus> };
  const rows = new Map<string, Row>();
  for (const plan of plans) {
    const idx = Math.round((plan.meetingDate.getTime() - DAY_MS - first.getTime()) / DAY_MS);
    if (idx < 0 || idx >= dates.length) continue;
    for (const a of plan.attendees) {
      const key = a.userId || `guest:${a.name}`;
      if (!rows.has(key)) {
        rows.set(key, { name: a.user?.name ?? a.name, eid: a.user?.eid ?? null, detail: a.user?.designation ?? a.designation ?? '', guest: !a.userId, byDay: new Map() });
      }
      rows.get(key)!.byDay.set(idx, currentAttendeeStatus(a.status) as DailyStatus);
    }
  }

  const toPerson = (r: Row): ExportPerson => ({
    name: r.name,
    eid: r.eid,
    detail: r.detail,
    longLeave: false,
    days: dates.map((_, i) => ({ status: r.byDay.get(i) ?? null, by: null, at: null })),
  });
  const all = Array.from(rows.values()).sort((a, b) => a.name.localeCompare(b.name));
  const sections = [
    { title: 'Staff', detailLabel: 'Designation', people: all.filter((r) => !r.guest).map(toPerson) },
    { title: 'Guests', detailLabel: 'Designation', people: all.filter((r) => r.guest).map(toPerson) },
  ].filter((s) => s.people.length > 0);

  const label = `${year}-${String(month).padStart(2, '0')}`;
  return attendanceExportResponse(
    {
      type: 'monthly',
      heading: 'Work Plan Attendance',
      title: first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      fileLabel: label,
      dates,
      sections,
      codes: ['PRESENT', 'ABSENT', 'LEAVE', 'ON_TOUR'],
    },
    format,
    `Work-Plan-Attendance-${label}`
  );
}
