import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await prisma.driverVehicle.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const role = (session.user as any).role;
  if (role !== 'ADMIN' && role !== 'DIRECTOR') {
    return NextResponse.json({ error: 'Only Admin or Director can manage Master Data.' }, { status: 403 });
  }

  const body = await req.json();
  const data: Record<string, any> = {};
  for (const key of ['driverName', 'vehicle', 'vehicleNumberPlate', 'active'] as const) if (body[key] !== undefined) data[key] = body[key];
  if (body.rate !== undefined) data.rate = body.rate === '' || body.rate == null ? null : Number(body.rate);
  if (body.dailyWage !== undefined) data.dailyWage = body.dailyWage === '' || body.dailyWage == null ? null : Number(body.dailyWage);

  const updated = await prisma.driverVehicle.update({ where: { id: params.id }, data });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await prisma.driverVehicle.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const role = (session.user as any).role;
  if (role !== 'ADMIN' && role !== 'DIRECTOR') {
    return NextResponse.json({ error: 'Only Admin or Director can manage Master Data.' }, { status: 403 });
  }

  await prisma.driverVehicle.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
