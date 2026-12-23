import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canActOnRequisitionForNode, canUserFillNode } from '@/lib/org';

/**
 * Cancel a requisition — only the requesting unit's actual head (or
 * Director) may do this, and only while it's still unfulfilled. Admin does
 * **not** get a blanket bypass here (confirmed decision, same as fulfill —
 * see canActOnRequisitionForNode). Once any worker has been dispatched
 * against it, it has to be unwound fulfillment-by-fulfillment first (see the
 * [id]/fulfill/[workerRowId] route) rather than silently discarding a real
 * dispatched worker's row.
 */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await prisma.manpowerRequisition.findUnique({
    where: { id: params.id },
    include: {
      sectionEntry: { select: { orgNodeId: true, workPlan: { select: { status: true } } } },
      fulfillments: { select: { id: true } },
    },
  });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const isAllowed = row.sectionEntry.orgNodeId
    ? await canActOnRequisitionForNode({ id: userId, systemRole: role }, row.sectionEntry.orgNodeId)
    : role === 'DIRECTOR';
  if (!isAllowed) {
    return NextResponse.json(
      { error: 'You are not the head responsible for this unit/section. Admin does not get a blanket bypass for requisitions outside their own unit.' },
      { status: 403 }
    );
  }
  if (row.sectionEntry.workPlan?.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'This Work Plan is published and locked.' }, { status: 423 });
  }
  if (row.fulfillments.length > 0) {
    return NextResponse.json(
      { error: 'This requisition already has dispatched workers — remove them first before cancelling.' },
      { status: 409 }
    );
  }
  if (row.driverVehicleId) {
    const assigned = await prisma.workDistributionGroupDriver.findFirst({
      where: { group: { sourceEntryId: row.sectionEntryId }, driverVehicleId: row.driverVehicleId },
    });
    if (assigned) {
      return NextResponse.json(
        { error: 'Mechanical has already assigned this driver & vehicle — ask them to un-assign it before cancelling.' },
        { status: 409 }
      );
    }
  }

  await prisma.manpowerRequisition.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}

/**
 * Edit a requisition — the requesting unit's head (same rule as raising it).
 * Quantity (never below the workers already dispatched) and "For" can always
 * change while the plan is open; the manpower type and the unit it is asked
 * from only while nobody has been dispatched yet. Driver & vehicle requests
 * only change their "For".
 */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const role = (session.user as any).role;
  const userId = (session.user as any).id;

  const row = await prisma.manpowerRequisition.findUnique({
    where: { id: params.id },
    include: {
      sectionEntry: { select: { orgNodeId: true, workPlan: { select: { status: true } } } },
      fulfillments: { select: { id: true } },
    },
  });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const nodeId = row.sectionEntry.orgNodeId;
  if (!nodeId || !(await canUserFillNode({ id: userId, systemRole: role }, nodeId))) {
    return NextResponse.json({ error: 'Only the head of the unit that raised this requisition can change it.' }, { status: 403 });
  }
  if (row.sectionEntry.workPlan?.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'This Work Plan is published and locked.' }, { status: 423 });
  }

  const body = await req.json().catch(() => ({}));
  const data: Record<string, any> = {};
  if (body.purpose !== undefined) {
    const p = String(body.purpose ?? '').trim();
    if (!p) return NextResponse.json({ error: 'Say what the manpower is needed for.' }, { status: 400 });
    data.purpose = p;
  }
  if (!row.driverVehicleId) {
    if (body.quantity !== undefined) {
      const q = Math.round(Number(body.quantity));
      if (!Number.isFinite(q) || q < 1) return NextResponse.json({ error: 'Quantity must be at least 1.' }, { status: 400 });
      if (q < row.fulfillments.length) {
        return NextResponse.json({ error: `${row.fulfillments.length} worker(s) are already dispatched — remove some first to ask for fewer.` }, { status: 409 });
      }
      data.quantity = q;
    }
    const typeChange = body.manpowerTypeId !== undefined && body.manpowerTypeId !== row.manpowerTypeId;
    const targetChange = body.targetOrgNodeId !== undefined && body.targetOrgNodeId !== row.targetOrgNodeId;
    if (typeChange || targetChange) {
      if (row.fulfillments.length > 0) {
        return NextResponse.json({ error: 'Workers are already dispatched — the manpower type and unit can no longer change.' }, { status: 409 });
      }
      if (targetChange) {
        if (body.targetOrgNodeId === nodeId) return NextResponse.json({ error: 'Cannot requisition manpower from your own unit.' }, { status: 400 });
        const target = await prisma.orgNode.findUnique({ where: { id: String(body.targetOrgNodeId) }, select: { id: true } });
        if (!target) return NextResponse.json({ error: 'Target unit not found.' }, { status: 400 });
        data.targetOrgNodeId = target.id;
      }
      if (typeChange) {
        const type = await prisma.manpowerType.findUnique({ where: { id: String(body.manpowerTypeId) } });
        if (!type || !type.active) return NextResponse.json({ error: 'That manpower type is not available.' }, { status: 400 });
        data.manpowerTypeId = type.id;
        data.manpowerLabel = type.label;
      }
    }
  }
  const updated = await prisma.manpowerRequisition.update({ where: { id: row.id }, data });
  return NextResponse.json(updated);
}
