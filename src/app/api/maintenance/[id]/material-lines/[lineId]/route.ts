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

export async function PATCH(req: Request, { params }: { params: { id: string; lineId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  const body = await req.json();
  const data: Record<string, any> = {};
  if (body.toolId !== undefined) {
    data.toolId = body.toolId;
    if (body.rate === undefined && body.unit === undefined) {
      const tool = await prisma.toolEquipment.findUnique({ where: { id: body.toolId }, select: { rate: true, unit: true } });
      data.rate = tool?.rate ?? null;
      data.unit = tool?.unit ?? null;
    }
  }
  if (body.qty !== undefined) data.qty = body.qty === '' || body.qty == null ? null : Number(body.qty);
  if (body.unit !== undefined) data.unit = body.unit?.trim() || null;
  if (body.rate !== undefined) data.rate = body.rate === '' || body.rate == null ? null : Number(body.rate);
  if (body.remarks !== undefined) data.remarks = body.remarks?.trim() || null;

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  }

  const updated = await prisma.maintenanceMaterialLine.update({
    where: { id: params.lineId },
    data,
    include: { tool: { select: { id: true, name: true, rate: true, unit: true } } },
  });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string; lineId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  await prisma.maintenanceMaterialLine.delete({ where: { id: params.lineId } });
  return NextResponse.json({ ok: true });
}
