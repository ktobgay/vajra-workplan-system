import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { siteLabel } from '@/lib/sites';
import { bhutanNow, parseAttendanceCode } from '@/lib/attendanceQr';
import { parseAttendanceDate, STATUS_LABEL, type DailyStatus } from '@/lib/dailyAttendance';
import { saveDailyAttendance } from '@/lib/dailyAttendanceSave';

/**
 * QR scan from a person's ID card, for today (Bhutan date).
 *   { code }          → who it is and how they're marked today (nothing saved)
 *   { code, status }  → saves Present or LP (Late Present) — the person scanning picks
 * Same permission and audit log as marking by hand on the Daily Attendance page.
 */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 });
  const userId = (session.user as any).id as string;

  const { code, status: wanted } = await req.json().catch(() => ({}));
  if (wanted !== undefined && wanted !== 'PRESENT' && wanted !== 'LATE_PRESENT') {
    return NextResponse.json({ error: 'Choose Present or LP.' }, { status: 400 });
  }
  const parsed = typeof code === 'string' ? parseAttendanceCode(code) : null;
  if (!parsed) return NextResponse.json({ error: 'This isn’t a Vajra attendance QR code.' }, { status: 400 });

  const site = currentSite();
  if (parsed.site !== site) {
    return NextResponse.json({ error: `This card belongs to ${siteLabel(parsed.site)}. You are signed in to ${siteLabel(site)}.` }, { status: 409 });
  }

  const person =
    parsed.kind === 'USER'
      ? await prisma.user.findUnique({ where: { id: parsed.id }, select: { name: true, eid: true, designation: true, active: true, documentsUrl: true } }).then((u) => u && { name: u.name, eid: u.eid, detail: u.designation ?? '', active: u.active, documentsUrl: u.documentsUrl })
      : parsed.kind === 'WORKER'
        ? await prisma.worker.findUnique({ where: { id: parsed.id }, select: { name: true, eid: true, designation: true, active: true, documentsUrl: true } }).then((w) => w && { name: w.name, eid: w.eid, detail: w.designation, active: w.active, documentsUrl: w.documentsUrl })
        : await prisma.driverVehicle.findUnique({ where: { id: parsed.id }, select: { driverName: true, eid: true, vehicle: true, active: true, documentsUrl: true } }).then((d) => d && { name: d.driverName, eid: d.eid, detail: d.vehicle ?? 'Driver', active: d.active, documentsUrl: d.documentsUrl });
  if (!person) return NextResponse.json({ error: 'No one with this card was found — it may have been removed from Master Data.' }, { status: 404 });
  if (!person.active) return NextResponse.json({ error: `${person.name} is marked inactive in Master Data.` }, { status: 409 });

  const now = bhutanNow();
  const date = parseAttendanceDate(now.date)!;
  const field = parsed.kind === 'USER' ? 'userId' : parsed.kind === 'WORKER' ? 'workerId' : 'driverVehicleId';
  const existing = await prisma.dailyAttendance.findFirst({
    where: { date, [field]: parsed.id },
    include: { markedBy: { select: { name: true } } },
  });
  const base = { name: person.name, detail: [person.eid, person.detail].filter(Boolean).join(' · '), kind: parsed.kind, date: now.date, time: now.time, documentsUrl: person.documentsUrl ?? null };
  const label = (st: string) => STATUS_LABEL[st as DailyStatus] ?? st;

  if (!wanted) {
    return NextResponse.json({
      ...base,
      saved: false,
      status: existing?.status ?? null,
      statusLabel: existing ? label(existing.status) : null,
      markedBy: existing?.markedBy.name ?? null,
    });
  }

  await saveDailyAttendance(date, [{ kind: parsed.kind, id: parsed.id, status: wanted }], userId);
  return NextResponse.json({
    ...base,
    saved: true,
    previous: existing?.status ?? null,
    status: wanted,
    statusLabel: wanted === 'LATE_PRESENT' ? 'Late Present (LP)' : 'Present',
  });
}
