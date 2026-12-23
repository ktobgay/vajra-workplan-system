import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { cleanEid, duplicateEidError, eidInUse } from '@/lib/eid';
import { getDriverOwnerNode, canManageDriverVehicleMasterData } from '@/lib/org';
import { parseAttendanceDate, unavailableForDate } from '@/lib/dailyAttendance';
import { can, isAdminOrDirectorRole } from '@/lib/access';
import { PROFILE_KEYS } from '@/lib/personProfileFields';
import { parseProfile } from '@/lib/personProfile';
import { photoTimes } from '@/lib/personPhoto';

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const activeOnly = searchParams.get('activeOnly') === '1';
  // ?unit=<orgNodeId> — the list only as that unit's own manpower, so empty
  // for any unit other than the one that owns it (Mechanical).
  const unit = searchParams.get('unit');
  if (unit && unit !== (await getDriverOwnerNode())?.id) return NextResponse.json([]);

  const where: any = {};
  if (activeOnly) where.active = true;

  // Personal details (phone, blood group, address, CID…) are only for Admin/Director; every signed-in user gets this list.
  const role = (session.user as any).role;
  const hide = (await can(session.user as any, 'personalDetails', isAdminOrDirectorRole(role)))
    ? {}
    : Object.fromEntries([...PROFILE_KEYS.filter((k) => k !== 'joiningDate'), 'accountNumber', 'employmentType'].map((k) => [k, null]));
  const photoAt = await photoTimes('DRIVER');
  const rows = (await prisma.driverVehicle.findMany({ where, orderBy: { order: 'asc' } })).map((r) => ({ ...r, ...hide, photoAt: photoAt.get(r.id) ?? null }));
  const date = parseAttendanceDate(searchParams.get('date'));
  if (date) {
    const { driverIds } = await unavailableForDate(date);
    return NextResponse.json(rows.map((r) => ({ ...r, unavailable: driverIds.has(r.id) })));
  }
  return NextResponse.json(rows);
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const { driverName, vehicle, vehicleNumberPlate, rate, dailyWage, eid } = body;
  const profile = parseProfile(body);
  if ('error' in profile) return NextResponse.json({ error: profile.error }, { status: 400 });
  const num = (v: unknown) => (v === '' || v == null ? null : Number(v));
  const text = (v: unknown, max = 40) => (typeof v === 'string' ? v.trim().slice(0, max) || null : null);
  if (!driverName) return NextResponse.json({ error: 'driverName is required' }, { status: 400 });

  if (!(await canManageDriverVehicleMasterData({ id: (session.user as any).id, systemRole: (session.user as any).role }))) {
    return NextResponse.json({ error: 'Only Admin, Director or the Mechanical unit head can manage Drivers & Vehicles.' }, { status: 403 });
  }

  const count = await prisma.driverVehicle.count();
  const taken = await eidInUse(cleanEid(eid), { kind: 'DRIVER' });
  if (taken) return NextResponse.json({ error: taken }, { status: 409 });
  let row;
  try {
  row = await prisma.driverVehicle.create({
    data: {
      driverName,
      eid: cleanEid(eid),
      vehicle: vehicle || null,
      vehicleNumberPlate: vehicleNumberPlate || null,
      rate: rate === '' || rate == null ? null : Number(rate),
      dailyWage: dailyWage === '' || dailyWage == null ? null : Number(dailyWage),
      otNormalWage: num(body.otNormalWage),
      otOddWage: num(body.otOddWage),
      accountNumber: text(body.accountNumber),
      employmentType: text(body.employmentType),
      ...profile.data,
      order: count,
    },
  });
  } catch (e) {
    const msg = duplicateEidError(e);
    if (msg) return NextResponse.json({ error: msg }, { status: 409 });
    throw e;
  }
  return NextResponse.json(row, { status: 201 });
}
