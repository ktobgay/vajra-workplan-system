import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { siteLabel } from '@/lib/sites';
import { bhutanNow, isLate, parseAttendanceCode, LATE_AFTER } from '@/lib/attendanceQr';
import { parseAttendanceDate, STATUS_LABEL, type DailyStatus } from '@/lib/dailyAttendance';
import { saveDailyAttendance } from '@/lib/dailyAttendanceSave';

/**
 * QR scan from a person's ID card — body { code }. Marks them for today
 * (Bhutan date): Present, or LP (Late Present) if scanned after 07:45.
 * Someone already marked today is left as they are (the status can still be
 * changed by hand on the Daily Attendance page). Same permission and audit
 * log as marking by hand.
 */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 });
  const userId = (session.user as any).id as string;

  const { code } = await req.json().catch(() => ({}));
  const parsed = typeof code === 'string' ? parseAttendanceCode(code) : null;
  if (!parsed) return NextResponse.json({ error: 'This isn’t a Vajra attendance QR code.' }, { status: 400 });

  const site = currentSite();
  if (parsed.site !== site) {
    return NextResponse.json({ error: `This card belongs to ${siteLabel(parsed.site)}. You are signed in to ${siteLabel(site)}.` }, { status: 409 });
  }

  const person =
    parsed.kind === 'USER'
      ? await prisma.user.findUnique({ where: { id: parsed.id }, select: { name: true, designation: true, active: true } }).then((u) => u && { name: u.name, detail: u.designation ?? '', active: u.active })
      : parsed.kind === 'WORKER'
        ? await prisma.worker.findUnique({ where: { id: parsed.id }, select: { name: true, designation: true, active: true } }).then((w) => w && { name: w.name, detail: w.designation, active: w.active })
        : await prisma.driverVehicle.findUnique({ where: { id: parsed.id }, select: { driverName: true, vehicle: true, active: true } }).then((d) => d && { name: d.driverName, detail: d.vehicle ?? 'Driver', active: d.active });
  if (!person) return NextResponse.json({ error: 'No one with this card was found — it may have been removed from Master Data.' }, { status: 404 });
  if (!person.active) return NextResponse.json({ error: `${person.name} is marked inactive in Master Data.` }, { status: 409 });

  const now = bhutanNow();
  const date = parseAttendanceDate(now.date)!;
  const field = parsed.kind === 'USER' ? 'userId' : parsed.kind === 'WORKER' ? 'workerId' : 'driverVehicleId';
  const existing = await prisma.dailyAttendance.findFirst({
    where: { date, [field]: parsed.id },
    include: { markedBy: { select: { name: true } } },
  });
  const base = { name: person.name, detail: person.detail, kind: parsed.kind, date: now.date, time: now.time };
  if (existing) {
    return NextResponse.json({
      ...base,
      already: true,
      status: existing.status,
      statusLabel: STATUS_LABEL[existing.status as DailyStatus] ?? existing.status,
      markedBy: existing.markedBy.name,
    });
  }

  const status: DailyStatus = isLate(now.minutes) ? 'LATE_PRESENT' : 'PRESENT';
  await saveDailyAttendance(date, [{ kind: parsed.kind, id: parsed.id, status }], userId);
  return NextResponse.json({
    ...base,
    already: false,
    status,
    statusLabel: status === 'LATE_PRESENT' ? `Late Present (after ${String(LATE_AFTER.hour).padStart(2, '0')}:${String(LATE_AFTER.minute).padStart(2, '0')})` : 'Present',
  });
}
