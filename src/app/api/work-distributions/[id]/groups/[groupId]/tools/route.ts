import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode, getGroupOrgNodeId } from '@/lib/org';
import { getClaimedQuantities } from '@/lib/toolStock';
import { groupWorkItemIds } from '@/lib/groupWorkItem';

export async function POST(req: Request, { params }: { params: { id: string; groupId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (dist.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Roster is published and locked.' }, { status: 423 });
  }

  const groupOrgNodeId = await getGroupOrgNodeId(params.groupId);
  if (!groupOrgNodeId) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const isAllowed = await canUserFillNode({ id: userId, systemRole: role }, groupOrgNodeId);
  if (!isAllowed) {
    return NextResponse.json({ error: 'You are not the head responsible for this unit/section.' }, { status: 403 });
  }

  const { toolId, quantityRequested, entryItemId: rawItem } = await req.json();
  if (!toolId) return NextResponse.json({ error: 'toolId is required' }, { status: 400 });
  const qty = Number(quantityRequested) > 0 ? Math.floor(Number(quantityRequested)) : 1;

  // Which work item of the group's Work Plan entry it is for (none = not for one item).
  const itemIds = await groupWorkItemIds(params.groupId);
  const entryItemId = typeof rawItem === 'string' && rawItem ? rawItem : null;
  if (entryItemId && !itemIds.includes(entryItemId)) return NextResponse.json({ error: 'That work item is not in this group.' }, { status: 400 });
  if (!entryItemId && itemIds.length > 0) return NextResponse.json({ error: 'Pick the work item this material is for.' }, { status: 400 });

  const existing = await prisma.workDistributionGroupTool.findFirst({ where: { groupId: params.groupId, toolId, entryItemId } });
  if (existing) {
    return NextResponse.json({ error: entryItemId ? 'This material is already requested for that work item — change its quantity instead.' : 'This tool/equipment is already in this group.' }, { status: 409 });
  }

  // Re-check availability server-side — the client's picker already filters this,
  // but two people could race to request the last unit(s) of a quantity-capped tool.
  const tool = await prisma.toolEquipment.findUnique({ where: { id: toolId } });
  if (!tool) return NextResponse.json({ error: 'Tool/equipment not found.' }, { status: 404 });
  if (tool.quantity != null) {
    const checkedOutCount = (await getClaimedQuantities({ toolId })).get(toolId) ?? 0;
    if (checkedOutCount + qty > tool.quantity) {
      return NextResponse.json(
        { error: `Only ${tool.quantity - checkedOutCount} unit(s) of this tool/equipment are currently available.` },
        { status: 409 }
      );
    }
  }

  // Adding a tool here is a requisition — nothing is issued until the Store &
  // Procurement head issues it from the Tool Requisitions page.
  const count = await prisma.workDistributionGroupTool.count({ where: { groupId: params.groupId } });
  const row = await prisma.workDistributionGroupTool.create({
    data: { groupId: params.groupId, toolId, entryItemId, quantityRequested: qty, issued: false, order: count, rate: tool.rate ?? null },
    include: { tool: true },
  });
  return NextResponse.json(row, { status: 201 });
}
