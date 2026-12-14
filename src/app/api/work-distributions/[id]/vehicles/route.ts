import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isMechanicalHead } from '@/lib/org';
import { vehicleStatusList } from '@/lib/vehicleStatus';

/**
 * The day's vehicles: Deployed (assigned to a group), Under maintenance
 * (Mechanical marked it) or Idle (neither). Only Mechanical's head (and
 * Admin/Director) can mark maintenance; everyone signed in can read.
 */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = { id: (session.user as any).id, systemRole: (session.user as any).role };
  const [vehicles, canEdit] = await Promise.all([vehicleStatusList(params.id), isMechanicalHead(user)]);
  return NextResponse.json({ vehicles, canEdit });
}

/** Body: { driverVehicleId, maintenance: boolean, remarks? } */
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = { id: (session.user as any).id, systemRole: (session.user as any).role };
  if (!(await isMechanicalHead(user))) {
    return NextResponse.json({ error: 'Only the Mechanical head can mark vehicles under maintenance.' }, { status: 403 });
  }
  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id }, select: { status: true } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (dist.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Roster is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
  }

  const body = await req.json().catch(() => ({}));
  const driverVehicleId = typeof body.driverVehicleId === 'string' ? body.driverVehicleId : '';
  if (!driverVehicleId || !(await prisma.driverVehicle.findUnique({ where: { id: driverVehicleId }, select: { id: true } }))) {
    return NextResponse.json({ error: 'Vehicle not found.' }, { status: 404 });
  }
  const key = { workDistributionId_driverVehicleId: { workDistributionId: params.id, driverVehicleId } };
  if (body.maintenance) {
    const remarks = typeof body.remarks === 'string' ? body.remarks.trim().slice(0, 300) || null : null;
    await prisma.workDistributionVehicleStatus.upsert({
      where: key,
      create: { workDistributionId: params.id, driverVehicleId, status: 'MAINTENANCE', remarks },
      update: { status: 'MAINTENANCE', remarks },
    });
  } else {
    await prisma.workDistributionVehicleStatus.deleteMany({ where: { workDistributionId: params.id, driverVehicleId } });
  }
  return NextResponse.json({ vehicles: await vehicleStatusList(params.id) });
}
