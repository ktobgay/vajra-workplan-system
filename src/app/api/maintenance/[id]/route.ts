import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isMechanicalHeadStrict } from '@/lib/org';

async function checkAccess(session: any) {
  const allowed = await isMechanicalHeadStrict({ id: session.user.id, systemRole: session.user.role });
  if (!allowed) return { error: 'Only Director or the Mechanical unit head can manage this — not Admin.', status: 403 } as const;
  return { ok: true } as const;
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  const row = await prisma.maintenanceRecord.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await req.json();
  const data: Record<string, any> = {};
  if (body.date !== undefined) data.date = new Date(body.date);
  if (body.site !== undefined) data.site = String(body.site).trim();
  if (body.driverVehicleId !== undefined) data.driverVehicleId = body.driverVehicleId;
  if (body.dayWorkDetail !== undefined) data.dayWorkDetail = Array.isArray(body.dayWorkDetail) ? body.dayWorkDetail : [];
  if (body.overtimeDetail !== undefined) data.overtimeDetail = Array.isArray(body.overtimeDetail) ? body.overtimeDetail : [];

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  }

  const updated = await prisma.maintenanceRecord.update({ where: { id: params.id }, data });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  const row = await prisma.maintenanceRecord.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  await prisma.maintenanceRecord.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
