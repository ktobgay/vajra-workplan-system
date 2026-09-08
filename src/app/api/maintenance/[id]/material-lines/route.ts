import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isMechanicalHeadStrict } from '@/lib/org';

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const allowed = await isMechanicalHeadStrict({ id: userId, systemRole: role });
  if (!allowed) {
    return NextResponse.json({ error: 'Only Director or the Mechanical unit head can add this — not Admin.' }, { status: 403 });
  }

  const record = await prisma.maintenanceRecord.findUnique({ where: { id: params.id } });
  if (!record) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const { toolId, qty, remarks } = await req.json();
  if (!toolId) return NextResponse.json({ error: 'toolId is required' }, { status: 400 });

  const tool = await prisma.toolEquipment.findUnique({ where: { id: toolId }, select: { rate: true, unit: true } });

  const count = await prisma.maintenanceMaterialLine.count({ where: { recordId: params.id } });
  const row = await prisma.maintenanceMaterialLine.create({
    data: {
      recordId: params.id,
      toolId,
      qty: qty === '' || qty == null ? null : Number(qty),
      unit: tool?.unit ?? null,
      rate: tool?.rate ?? null,
      remarks: remarks?.trim() || null,
      order: count,
    },
    include: { tool: { select: { id: true, name: true, rate: true, unit: true } } },
  });
  return NextResponse.json(row, { status: 201 });
}
