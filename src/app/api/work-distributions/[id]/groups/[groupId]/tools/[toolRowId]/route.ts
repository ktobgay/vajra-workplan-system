import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode, isStoreProcurementHead, isStoreProcurementHeadStrict, getGroupOrgNodeId } from '@/lib/org';
import { issuedQuantity, usedQuantity } from '@/lib/toolRequisition';
import { getClaimedQuantities } from '@/lib/toolStock';
import { groupWorkItemIds } from '@/lib/groupWorkItem';
import { startBatches, syncBatches } from '@/lib/fifoLedger';

function parseCount(v: unknown): number | null {
  const n = Number(v);
  return v !== '' && v !== null && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

export async function DELETE(req: Request, { params }: { params: { id: string; groupId: string; toolRowId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (dist.status === 'PUBLISHED') return NextResponse.json({ error: 'Roster is published and locked.' }, { status: 423 });

  const groupOrgNodeId = await getGroupOrgNodeId(params.groupId);
  if (!groupOrgNodeId) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const user = { id: (session.user as any).id, systemRole: (session.user as any).role };
  if (!(await canUserFillNode(user, groupOrgNodeId))) {
    return NextResponse.json({ error: 'You are not the head responsible for this unit/section.' }, { status: 403 });
  }

  const row = await prisma.workDistributionGroupTool.findUnique({ where: { id: params.toolRowId } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (row.issued) {
    return NextResponse.json(
      { error: 'This has already been issued by Store & Procurement — ask them to undo the issue before removing it.' },
      { status: 409 }
    );
  }

  await prisma.workDistributionGroupTool.delete({ where: { id: params.toolRowId } });
  return NextResponse.json({ ok: true });
}

// Two kinds of edit share this route:
// - the requesting unit's head: requested quantity (only until issued) and
//   rate — both blocked once the roster is locked;
// - the Store & Procurement Section head (or Director — Admin excluded, same
//   as the Tool Requisitions page): issued and returned quantities — never
//   blocked by the lock, since issuing/returns happen after the plan day.
export async function PATCH(req: Request, { params }: { params: { id: string; groupId: string; toolRowId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const groupOrgNodeId = await getGroupOrgNodeId(params.groupId);
  if (!groupOrgNodeId) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const row = await prisma.workDistributionGroupTool.findUnique({ where: { id: params.toolRowId } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const user = { id: (session.user as any).id, systemRole: (session.user as any).role };
  const body = await req.json();
  const data: Record<string, any> = {};

  const wantsHeadEdit = body.quantityRequested !== undefined || body.rate !== undefined || body.entryItemId !== undefined;
  const wantsStoreEdit = body.quantityIssued !== undefined || body.quantityReturned !== undefined;

  if (wantsHeadEdit) {
    const isUsingHead = await canUserFillNode(user, groupOrgNodeId);
    // Rate has always also been editable by Store & Procurement.
    const mayEditRate = isUsingHead || (await isStoreProcurementHead(user));
    if ((body.quantityRequested !== undefined || body.entryItemId !== undefined) && !isUsingHead) {
      return NextResponse.json({ error: 'Only the requesting unit’s head can change the requested quantity.' }, { status: 403 });
    }
    if (body.rate !== undefined && !mayEditRate) {
      return NextResponse.json({ error: 'You are not authorized to change this rate.' }, { status: 403 });
    }
    if (dist.status === 'PUBLISHED') {
      return NextResponse.json({ error: 'Roster is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
    }

    if (body.rate !== undefined) data.rate = body.rate === '' || body.rate == null ? null : Number(body.rate);

    // Move the line to another work item of the group (allowed after issue too — it only says what it was for).
    if (body.entryItemId !== undefined) {
      const entryItemId = typeof body.entryItemId === 'string' && body.entryItemId ? body.entryItemId : null;
      const itemIds = await groupWorkItemIds(params.groupId);
      if (entryItemId && !itemIds.includes(entryItemId)) return NextResponse.json({ error: 'That work item is not in this group.' }, { status: 400 });
      const clash = await prisma.workDistributionGroupTool.findFirst({ where: { groupId: params.groupId, toolId: row.toolId, entryItemId, id: { not: row.id } } });
      if (clash) return NextResponse.json({ error: 'This material is already requested for that work item.' }, { status: 409 });
      data.entryItemId = entryItemId;
    }

    if (body.quantityRequested !== undefined) {
      if (row.issued) {
        return NextResponse.json({ error: 'Already issued — the requested quantity can no longer change.' }, { status: 409 });
      }
      const qty = Math.floor(Number(body.quantityRequested));
      if (!(qty > 0)) return NextResponse.json({ error: 'Quantity must be a positive number.' }, { status: 400 });
      const tool = await prisma.toolEquipment.findUnique({ where: { id: row.toolId } });
      if (tool?.quantity != null) {
        const otherUsage = (await getClaimedQuantities({ toolId: row.toolId, excludeRowId: row.id })).get(row.toolId) ?? 0;
        if (otherUsage + qty > tool.quantity) {
          return NextResponse.json(
            { error: `Only ${tool.quantity - otherUsage} unit(s) of this tool/equipment are currently available.` },
            { status: 409 }
          );
        }
      }
      data.quantityRequested = qty;
    }
  }

  if (wantsStoreEdit) {
    if (!(await isStoreProcurementHeadStrict(user))) {
      return NextResponse.json(
        { error: 'Only the Store & Procurement Section head (or Director) can record issued/returned quantities.' },
        { status: 403 }
      );
    }

    if (body.quantityIssued !== undefined) {
      if (row.returned) {
        return NextResponse.json({ error: 'The return is already recorded — undo it before changing the issued quantity.' }, { status: 409 });
      }
      if (body.quantityIssued === null) {
        data.issued = false;
        data.quantityIssued = null;
      } else {
        const n = parseCount(body.quantityIssued);
        if (n == null || n > row.quantityRequested) {
          return NextResponse.json({ error: `Issued quantity must be between 0 and ${row.quantityRequested} (the requested quantity).` }, { status: 400 });
        }
        data.issued = true;
        data.quantityIssued = n;
        // Nothing handed over means nothing to come back — close it straight away.
        if (n === 0) {
          data.returned = true;
          data.quantityReturned = 0;
        }
      }
    }

    if (body.quantityReturned !== undefined) {
      if (body.quantityReturned === null) {
        data.returned = false;
        data.quantityReturned = 0;
      } else {
        const issued = issuedQuantity({ ...row, ...data });
        if (issued == null) return NextResponse.json({ error: 'Issue it first before recording a return.' }, { status: 409 });
        const n = parseCount(body.quantityReturned);
        if (n == null || n > issued) {
          return NextResponse.json({ error: `Returned quantity must be between 0 and ${issued} (the issued quantity).` }, { status: 400 });
        }
        data.returned = true;
        data.quantityReturned = n;
      }
    }
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  }

  // Check and balance: once the return is recorded, the used quantity comes
  // off the item's stock in Master Data; undoing or changing the return puts
  // the difference back.
  const next = { ...row, ...data };
  const shouldDeduct = next.returned ? usedQuantity(next) : 0;
  const delta = shouldDeduct - row.stockDeducted;
  if (delta !== 0) data.stockDeducted = shouldDeduct;

  const actor = session.user?.name ?? 'Store';
  if (wantsStoreEdit) await startBatches(actor);
  const tool = await prisma.toolEquipment.findUnique({ where: { id: row.toolId }, select: { quantity: true } });
  const [updated] = await prisma.$transaction([
    prisma.workDistributionGroupTool.update({
      where: { id: params.toolRowId },
      data,
      include: { tool: true },
    }),
    ...(delta !== 0 && tool?.quantity != null
      ? [prisma.toolEquipment.update({ where: { id: row.toolId }, data: { quantity: { decrement: delta } } })]
      : []),
  ]);
  if (wantsStoreEdit) await syncBatches([row.toolId], actor);
  return NextResponse.json(updated);
}
