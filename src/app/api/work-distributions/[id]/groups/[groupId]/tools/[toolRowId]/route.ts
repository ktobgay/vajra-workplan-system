import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode, isStoreProcurementHead, getGroupOrgNodeId } from '@/lib/org';

async function checkAccess(session: any, distId: string, groupId: string) {
  const dist = await prisma.workDistribution.findUnique({ where: { id: distId } });
  if (!dist) return { error: 'Not found', status: 404 } as const;
  if (dist.status === 'PUBLISHED') return { error: 'Roster is published and locked.', status: 423 } as const;

  const groupOrgNodeId = await getGroupOrgNodeId(groupId);
  if (!groupOrgNodeId) return { error: 'Not found', status: 404 } as const;

  const role = session.user.role;
  const userId = session.user.id;
  const isAllowed = await canUserFillNode({ id: userId, systemRole: role }, groupOrgNodeId);
  if (!isAllowed) return { error: 'You are not the head responsible for this unit/section.', status: 403 } as const;

  return { ok: true } as const;
}

export async function DELETE(req: Request, { params }: { params: { id: string; groupId: string; toolRowId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session, params.id, params.groupId);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  await prisma.workDistributionGroupTool.delete({ where: { id: params.toolRowId } });
  return NextResponse.json({ ok: true });
}

// Marking a tool "returned" is deliberately not blocked by the roster being
// published/locked — returns are typically confirmed after the day is done.
// Either the unit that used it, or the Store & Procurement Section head who
// owns the equipment company-wide, can confirm return status.
export async function PATCH(req: Request, { params }: { params: { id: string; groupId: string; toolRowId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const groupOrgNodeId = await getGroupOrgNodeId(params.groupId);
  if (!groupOrgNodeId) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const isUsingHead = await canUserFillNode({ id: userId, systemRole: role }, groupOrgNodeId);
  const isProcurementHead = await isStoreProcurementHead({ id: userId, systemRole: role });
  if (!isUsingHead && !isProcurementHead) {
    return NextResponse.json({ error: 'You are not authorized to confirm this checkout.' }, { status: 403 });
  }

  const body = await req.json();
  const data: Record<string, any> = {};

  if (body.returned !== undefined) data.returned = !!body.returned;

  // Editing the per-use rate is a normal edit — blocked once the roster is
  // locked, same as quantity below.
  if (body.rate !== undefined) {
    const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
    if (dist?.status === 'PUBLISHED') {
      return NextResponse.json({ error: 'Roster is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
    }
    data.rate = body.rate === '' || body.rate == null ? null : Number(body.rate);
  }

  // Bumping how many units this group has claimed is a normal edit — unlike
  // "returned", it's blocked once the roster is locked, same as adding/
  // removing a tool.
  if (body.quantityUsed !== undefined) {
    const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
    if (dist?.status === 'PUBLISHED') {
      return NextResponse.json({ error: 'Roster is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
    }

    const qty = Math.floor(Number(body.quantityUsed));
    if (!(qty > 0)) return NextResponse.json({ error: 'Quantity must be a positive number.' }, { status: 400 });

    const row = await prisma.workDistributionGroupTool.findUnique({ where: { id: params.toolRowId } });
    if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const tool = await prisma.toolEquipment.findUnique({ where: { id: row.toolId } });
    if (tool?.quantity != null) {
      // Availability excluding this row's own current claim, since we're
      // replacing it rather than adding a new one.
      const inUse = await prisma.workDistributionGroupTool.aggregate({
        where: { toolId: row.toolId, returned: false, id: { not: params.toolRowId } },
        _sum: { quantityUsed: true },
      });
      const otherUsage = inUse._sum.quantityUsed ?? 0;
      if (otherUsage + qty > tool.quantity) {
        return NextResponse.json(
          { error: `Only ${tool.quantity - otherUsage} unit(s) of this tool/equipment are currently available.` },
          { status: 409 }
        );
      }
    }
    data.quantityUsed = qty;
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  }

  const updated = await prisma.workDistributionGroupTool.update({
    where: { id: params.toolRowId },
    data,
    include: { tool: true },
  });
  return NextResponse.json(updated);
}
