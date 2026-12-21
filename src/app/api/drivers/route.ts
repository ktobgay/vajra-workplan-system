import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { cleanEid, duplicateEidError, eidInUse } from '@/lib/eid';
import { getDriverOwnerNode, canManageDriverVehicleMasterData } from '@/lib/org';
import { parseAttendanceDate, unavailableForDate } from '@/lib/dailyAttendance';
import { can, isAdminOrDirectorRole } from '@/lib/access';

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

  // Phone and blood group are only for Admin/Director; every signed-in user gets this list.
  const role = (session.user as any).role;
  const hide = (await can(session.user as any, 'personalDetails', isAdminOrDirectorRole(role))) ? {} : { phone: null, bloodGroup: null };
  const rows = (await prisma.driverVehicle.findMany({ where, orderBy: { order: 'asc' } })).map((r) => ({ ...r, ...hide }));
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

  const { driverName, vehicle, vehicleNumberPlate, rate, dailyWage, eid } = await req.json();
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
