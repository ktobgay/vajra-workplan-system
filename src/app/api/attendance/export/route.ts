import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { currentAttendeeStatus, type CurrentAttendeeStatus } from '@/lib/attendance';

const STATUS_CODE: Record<CurrentAttendeeStatus, string> = { PRESENT: 'P', ABSENT: 'A', LEAVE: 'L', ON_TOUR: 'T' };

function csvEscape(v: string) {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * Monthly attendance register as CSV (opens directly in Excel — no new
 * dependency needed for that). One row per person who appears as an
 * attendee anywhere in the month, one column per calendar day, P/A/L/T
 * (T = On Tour) per day, plus a monthly total of each. Admin-only, same as the rest of
 * the Attendance report.
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (role !== 'ADMIN') return NextResponse.json({ error: 'Only Admin can export attendance.' }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const monthParam = searchParams.get('month'); // 'YYYY-MM'
  const match = monthParam ? /^(\d{4})-(\d{2})$/.exec(monthParam) : null;
  if (!match) return NextResponse.json({ error: 'month is required, as YYYY-MM' }, { status: 400 });
  const year = Number(match[1]);
  const month = Number(match[2]); // 1-indexed

  // meetingDate is always a genuinely UTC-midnight-anchored timestamp (see
  // CalendarDatePicker's own comment on this) — use UTC methods throughout
  // so this doesn't drift a day in a positive-offset timezone like Bhutan's.
  const rangeStart = new Date(Date.UTC(year, month - 1, 1));
  const rangeEnd = new Date(Date.UTC(year, month, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  const plans = await prisma.workPlan.findMany({
    where: { meetingDate: { gte: rangeStart, lt: rangeEnd } },
    orderBy: { meetingDate: 'asc' },
    select: {
      meetingDate: true,
      attendees: {
        select: { name: true, designation: true, status: true, userId: true, user: { select: { name: true, designation: true } } },
      },
    },
  });

  type Row = { key: string; name: string; designation: string; days: Map<number, string> };
  const rows = new Map<string, Row>();

  for (const plan of plans) {
    const day = plan.meetingDate.getUTCDate();
    for (const a of plan.attendees) {
      const key = a.userId || `guest:${a.name}`;
      const name = a.user?.name ?? a.name;
      const designation = a.user?.designation ?? a.designation ?? '';
      if (!rows.has(key)) rows.set(key, { key, name, designation, days: new Map() });
      rows.get(key)!.days.set(day, STATUS_CODE[currentAttendeeStatus(a.status)]);
    }
  }

  const sortedRows = Array.from(rows.values()).sort((a, b) => a.name.localeCompare(b.name));

  const header = [
    'Name',
    'Designation',
    ...Array.from({ length: daysInMonth }, (_, i) => String(i + 1)),
    'Present',
    'Absent',
    'Leave',
    'On Tour',
  ];

  const lines = [header.map(csvEscape).join(',')];
  for (const r of sortedRows) {
    const dayCells = Array.from({ length: daysInMonth }, (_, i) => r.days.get(i + 1) || '');
    const counts = { P: 0, A: 0, L: 0, T: 0 } as Record<string, number>;
    for (const code of r.days.values()) if (counts[code] !== undefined) counts[code]++;
    lines.push(
      [r.name, r.designation, ...dayCells, String(counts.P), String(counts.A), String(counts.L), String(counts.T)]
        .map((v) => csvEscape(String(v)))
        .join(',')
    );
  }

  const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(rangeStart);
  const csv = '﻿' + lines.join('\r\n'); // BOM so Excel opens UTF-8 correctly
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="Attendance-${monthLabel.replace(' ', '-')}.csv"`,
    },
  });
}
