import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canActOnRequisitionForNode } from '@/lib/org';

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
