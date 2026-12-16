import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { siteLabel } from '@/lib/sites';
import { bhutanNow, parseAttendanceCode } from '@/lib/attendanceQr';
import { parseAttendanceDate, STATUS_LABEL, type DailyStatus } from '@/lib/dailyAttendance';
import { saveDailyAttendance } from '@/lib/dailyAttendanceSave';
import { evaluateAttendanceGeofence } from '@/lib/geofence';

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

  const { code, status: wanted, auto, latitude, longitude, gpsAccuracy } = await req.json().catch(() => ({}));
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
      ? await prisma.user
          .findUnique({
            where: { id: parsed.id },
            select: { name: true, eid: true, designation: true, active: true, headOf: { take: 1, select: { orgNodeId: true } } },
          })
          .then((u) => u && { name: u.name, eid: u.eid, detail: u.designation ?? '', active: u.active, orgNodeId: u.headOf[0]?.orgNodeId ?? null })
      : parsed.kind === 'WORKER'
        ? await prisma.worker
            .findUnique({ where: { id: parsed.id }, select: { name: true, eid: true, designation: true, active: true, orgNodeId: true } })
            .then((w) => w && { name: w.name, eid: w.eid, detail: w.designation, active: w.active, orgNodeId: w.orgNodeId })
        : await prisma.driverVehicle
            .findUnique({ where: { id: parsed.id }, select: { driverName: true, eid: true, vehicle: true, active: true, orgNodeId: true } })
            .then((d) => d && { name: d.driverName, eid: d.eid, detail: d.vehicle ?? 'Driver', active: d.active, orgNodeId: d.orgNodeId });
  if (!person) return NextResponse.json({ error: 'No one with this card was found — it may have been removed from Master Data.' }, { status: 404 });
  if (!person.active) return NextResponse.json({ error: `${person.name} is marked inactive in Master Data.` }, { status: 409 });

  const now = bhutanNow();
  const date = parseAttendanceDate(now.date)!;
  const field = parsed.kind === 'USER' ? 'userId' : parsed.kind === 'WORKER' ? 'workerId' : 'driverVehicleId';
  const existing = await prisma.dailyAttendance.findFirst({
    where: { date, [field]: parsed.id },
    include: { markedBy: { select: { name: true } } },
  });
  const base = { name: person.name, detail: [person.eid, person.detail].filter(Boolean).join(' · '), kind: parsed.kind, date: now.date, time: now.time };
  const label = (st: string) => STATUS_LABEL[st as DailyStatus] ?? st;

  // Check if person's OrgNode has a shift configured for automatic PRESENT vs LATE_PRESENT
  let resolvedStatus: 'PRESENT' | 'LATE_PRESENT' | undefined = wanted;
  let autoDetected = false;
  if (!resolvedStatus && auto && person.orgNodeId) {
    const node = await prisma.orgNode.findUnique({
      where: { id: person.orgNodeId },
      select: { shiftStartTime: true, shiftLateAfter: true },
    });
    if (node?.shiftLateAfter) {
      resolvedStatus = now.time > node.shiftLateAfter ? 'LATE_PRESENT' : 'PRESENT';
      autoDetected = true;
    }
  }

  if (!resolvedStatus) {
    return NextResponse.json({
      ...base,
      saved: false,
      status: existing?.status ?? null,
      statusLabel: existing ? label(existing.status) : null,
      markedBy: existing?.markedBy.name ?? null,
    });
  }

  const scanner = await prisma.user.findUnique({
    where: { id: userId },
    select: { canBypassGeofence: true },
  });
  const bypassAllowed = Boolean(scanner?.canBypassGeofence);
  const geo = await evaluateAttendanceGeofence({
    latitude: typeof latitude === 'number' ? latitude : null,
    longitude: typeof longitude === 'number' ? longitude : null,
    gpsAccuracy: typeof gpsAccuracy === 'number' ? gpsAccuracy : null,
    orgNodeId: person.orgNodeId,
    bypassAllowed,
  });

  if (!geo.allowed) {
    return NextResponse.json({ error: geo.error || 'Outside allowed site zone.' }, { status: 403 });
  }

  await saveDailyAttendance(
    date,
    [
      {
        kind: parsed.kind,
        id: parsed.id,
        status: resolvedStatus,
        zoneName: geo.zoneName,
        distanceMeters: geo.distanceMeters,
        latitude: typeof latitude === 'number' ? latitude : null,
        longitude: typeof longitude === 'number' ? longitude : null,
      },
    ],
    userId
  );
  return NextResponse.json({
    ...base,
    saved: true,
    autoDetected,
    previous: existing?.status ?? null,
    status: resolvedStatus,
    statusLabel: resolvedStatus === 'LATE_PRESENT' ? 'Late Present (LP)' : 'Present',
    zoneName: geo.zoneName,
    distanceMeters: geo.distanceMeters,
  });
}
