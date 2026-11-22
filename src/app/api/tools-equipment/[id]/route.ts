import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canManageStoreProcurementMasterData } from '@/lib/org';

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await prisma.toolEquipment.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const allowed = await canManageStoreProcurementMasterData({ id: (session.user as any).id });
  if (!allowed) {
    return NextResponse.json({ error: 'Only the Store & Procurement Section head can manage this — not even Admin or Director.' }, { status: 403 });
  }

  const body = await req.json();
  const data: Record<string, any> = {};
  for (const key of ['name', 'active', 'unit'] as const) if (body[key] !== undefined) data[key] = body[key];
  if (body.rate !== undefined) data.rate = body.rate === '' || body.rate === null ? null : Number(body.rate);
  if (body.quantity !== undefined) data.quantity = body.quantity === '' || body.quantity === null ? null : Number(body.quantity);
  for (const key of ['specification', 'remark'] as const) {
    if (body[key] !== undefined) data[key] = body[key] == null ? null : String(body[key]).trim() || null;
  }
  if (body.orgNodeId !== undefined) data.orgNodeId = body.orgNodeId || null;

  const updated = await prisma.toolEquipment.update({
    where: { id: params.id },
    data,
    include: { orgNode: { select: { id: true, name: true } } },
  });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await prisma.toolEquipment.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const allowed = await canManageStoreProcurementMasterData({ id: (session.user as any).id });
  if (!allowed) {
    return NextResponse.json({ error: 'Only the Store & Procurement Section head can manage this — not even Admin or Director.' }, { status: 403 });
  }

  await prisma.toolEquipment.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
