import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { parseAttendanceDate } from '@/lib/dailyAttendance';
import { buildAttendanceExport } from '@/lib/dailyAttendanceExport';
import { attendanceExportResponse } from '@/lib/attendanceExportResponse';

/**
 * Daily Attendance export — any signed-in user.
 *   ?type=daily&date=YYYY-MM-DD   or   ?type=monthly&month=YYYY-MM
 *   &format=xlsx|pdf
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const sp = new URL(req.url).searchParams;
  const type = sp.get('type') === 'monthly' ? 'monthly' : 'daily';
  const format = sp.get('format') === 'pdf' ? 'pdf' : 'xlsx';
  const start = type === 'daily' ? parseAttendanceDate(sp.get('date')) : parseAttendanceDate(`${sp.get('month') ?? ''}-01`);
  if (!start) {
    return NextResponse.json({ error: type === 'daily' ? 'date (YYYY-MM-DD) is required' : 'month (YYYY-MM) is required' }, { status: 400 });
  }

  const data = await buildAttendanceExport(type, start);
  return attendanceExportResponse(data, format, `Attendance-${type === 'daily' ? 'Daily' : 'Monthly'}-${data.fileLabel}`);
}
