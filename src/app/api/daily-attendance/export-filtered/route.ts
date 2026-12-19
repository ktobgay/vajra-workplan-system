import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { attendanceRoster, parseAttendanceDate, STATUS_LABEL, subjectKey, type DailyStatus } from '@/lib/dailyAttendance';

function csvCell(v: unknown) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const fromStr = searchParams.get('from') || new Date().toISOString().slice(0, 10);
  const toStr = searchParams.get('to') || fromStr;
  const statusFilter = searchParams.get('status') || 'ALL';
  const sectionFilter = searchParams.get('section') || 'all';

  const fromDate = parseAttendanceDate(fromStr);
  const toDate = parseAttendanceDate(toStr);
  if (!fromDate || !toDate || fromDate > toDate || toDate.getTime() - fromDate.getTime() > 366 * 86400000) {
    return NextResponse.json({ error: 'Choose a date range of up to one year.' }, { status: 400 });
  }

  const [sections, rows] = await Promise.all([
    attendanceRoster(),
    prisma.dailyAttendance.findMany({
      where: { date: { gte: fromDate, lte: toDate } },
      include: { markedBy: { select: { name: true } } },
      orderBy: { date: 'desc' },
    }),
  ]);

  const byDateKey = new Map<string, typeof rows[number]>();
  for (const r of rows) {
    const ymd = r.date.toISOString().slice(0, 10);
    const k = r.workerId
      ? subjectKey('WORKER', r.workerId)
      : r.driverVehicleId
        ? subjectKey('DRIVER', r.driverVehicleId)
        : subjectKey('USER', r.userId!);
    byDateKey.set(`${ymd}|${k}`, r);
  }

  const targetSections = sectionFilter === 'all' ? sections : sections.filter((s) => s.key === sectionFilter);
  const headers = ['Date', 'Department / Section', 'EID', 'Name', 'Designation', 'Status', 'Marked By'];
  const lines = [headers.join(',')];

  for (let d = new Date(fromDate); d <= toDate; d.setUTCDate(d.getUTCDate() + 1)) {
    const ymd = d.toISOString().slice(0, 10);
    for (const sec of targetSections) {
      for (const p of sec.people) {
        const rec = byDateKey.get(`${ymd}|${subjectKey(p.kind, p.id)}`);
        const st = rec?.status ?? 'BLANK';
        if (statusFilter !== 'ALL' && st !== statusFilter) continue;
        const label = rec ? STATUS_LABEL[rec.status as DailyStatus] ?? rec.status : 'Not Marked';
        lines.push(
          [
            ymd,
            sec.title,
            p.eid ?? '',
            p.name,
            p.detail,
            label,
            rec?.markedBy.name || '',
          ]
            .map(csvCell)
            .join(',')
        );
      }
    }
  }

  const filename = `Attendance_${fromStr}_to_${toStr}_${statusFilter.replace(/[^A-Z_]/g, '')}.csv`;
  return new NextResponse('\uFEFF' + lines.join('\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}
