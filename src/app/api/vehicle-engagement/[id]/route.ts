import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isMechanicalHeadStrict } from '@/lib/org';

async function checkAccess(session: any) {
  const role = session.user.role;
  const userId = session.user.id;
  const allowed = await isMechanicalHeadStrict({ id: userId, systemRole: role });
  if (!allowed) return { error: 'Only Director or the Mechanical unit head can manage this — not Admin.', status: 403 } as const;
  return { ok: true } as const;
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  const row = await prisma.vehicleEngagementRecord.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await req.json();
  const data: Record<string, any> = {};
  if (body.date !== undefined) data.date = new Date(body.date);
  if (body.driverVehicleId !== undefined) data.driverVehicleId = body.driverVehicleId;
  if (body.site !== undefined) data.site = String(body.site).trim();
  if (body.kmHr !== undefined) data.kmHr = body.kmHr === '' || body.kmHr == null ? null : Number(body.kmHr);
  if (body.rate !== undefined) data.rate = body.rate === '' || body.rate == null ? null : Number(body.rate);
  if (body.workExecuted !== undefined) data.workExecuted = body.workExecuted?.trim() || null;

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  }

  const updated = await prisma.vehicleEngagementRecord.update({
    where: { id: params.id },
    data,
    include: {
      driverVehicle: { select: { id: true, driverName: true, vehicle: true, vehicleNumberPlate: true, rate: true } },
      createdBy: { select: { id: true, name: true } },
    },
  });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  const row = await prisma.vehicleEngagementRecord.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  await prisma.vehicleEngagementRecord.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
