import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isMechanicalHeadStrict } from '@/lib/org';

const include = {
  driverVehicle: { select: { id: true, driverName: true, vehicle: true, vehicleNumberPlate: true } },
  createdBy: { select: { id: true, name: true } },
  labourLines: { orderBy: { order: 'asc' as const }, include: { worker: { select: { id: true, name: true, designation: true, dailyWage: true } } } },
  materialLines: { orderBy: { order: 'asc' as const }, include: { tool: { select: { id: true, name: true, rate: true, unit: true } } } },
};

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const allowed = await isMechanicalHeadStrict({ id: userId, systemRole: role });
  if (!allowed) {
    return NextResponse.json({ error: 'Only Director or the Mechanical unit head can view this — not Admin.' }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const start = searchParams.get('start');
  const end = searchParams.get('end');

  const where: any = {};
  if (start && end) where.date = { gte: new Date(start), lte: new Date(end) };

  const rows = await prisma.maintenanceRecord.findMany({
    where,
    orderBy: [{ date: 'desc' }, { order: 'asc' }],
    include,
  });
  return NextResponse.json(rows);
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const allowed = await isMechanicalHeadStrict({ id: userId, systemRole: role });
  if (!allowed) {
    return NextResponse.json({ error: 'Only Director or the Mechanical unit head can add this — not Admin.' }, { status: 403 });
  }

  const { date, site, driverVehicleId, dayWorkDetail, overtimeDetail } = await req.json();
  if (!date || !site || !driverVehicleId) {
    return NextResponse.json({ error: 'date, site, and driverVehicleId are required' }, { status: 400 });
  }

  const count = await prisma.maintenanceRecord.count();
  const row = await prisma.maintenanceRecord.create({
    data: {
      date: new Date(date),
      site: String(site).trim(),
      driverVehicleId,
      dayWorkDetail: Array.isArray(dayWorkDetail) ? dayWorkDetail : [],
      overtimeDetail: Array.isArray(overtimeDetail) ? overtimeDetail : [],
      order: count,
      createdByUserId: userId,
    },
    include,
  });
  return NextResponse.json(row, { status: 201 });
}
