import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isMechanicalHeadStrict } from '@/lib/org';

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

  const rows = await prisma.vehicleEngagementRecord.findMany({
    where,
    orderBy: [{ date: 'desc' }, { order: 'asc' }],
    include: {
      driverVehicle: { select: { id: true, driverName: true, vehicle: true, vehicleNumberPlate: true, rate: true } },
      createdBy: { select: { id: true, name: true } },
    },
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

  const { date, driverVehicleId, site, kmHr, rate, workExecuted } = await req.json();
  if (!date || !driverVehicleId || !site) {
    return NextResponse.json({ error: 'date, driverVehicleId, and site are required' }, { status: 400 });
  }

  let effectiveRate = rate === '' || rate == null ? null : Number(rate);
  if (effectiveRate == null) {
    const vehicle = await prisma.driverVehicle.findUnique({ where: { id: driverVehicleId }, select: { rate: true } });
    effectiveRate = vehicle?.rate ?? null;
  }

  const count = await prisma.vehicleEngagementRecord.count();
  const row = await prisma.vehicleEngagementRecord.create({
    data: {
      date: new Date(date),
      driverVehicleId,
      site: String(site).trim(),
      kmHr: kmHr === '' || kmHr == null ? null : Number(kmHr),
      rate: effectiveRate,
      workExecuted: workExecuted?.trim() || null,
      order: count,
      createdByUserId: userId,
    },
    include: {
      driverVehicle: { select: { id: true, driverName: true, vehicle: true, vehicleNumberPlate: true, rate: true } },
      createdBy: { select: { id: true, name: true } },
    },
  });
  return NextResponse.json(row, { status: 201 });
}
