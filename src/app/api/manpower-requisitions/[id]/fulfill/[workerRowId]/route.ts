import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canActOnRequisitionForNode } from '@/lib/org';

/**
 * Undo one fulfillment (remove a dispatched worker) — either the target
 * unit's head (who dispatched it) or the requesting unit's head (whose
 * roster the worker landed on) may undo it, same as either side of a
 * Tools & Equipment checkout can act on it elsewhere in the app.
 */
export async function DELETE(req: Request, { params }: { params: { id: string; workerRowId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const requisition = await prisma.manpowerRequisition.findUnique({
    where: { id: params.id },
    include: { sectionEntry: { select: { orgNodeId: true, workPlan: { select: { workDistribution: { select: { status: true } } } } } } },
  });
  if (!requisition) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const row = await prisma.workDistributionWorker.findUnique({ where: { id: params.workerRowId } });
  if (!row || row.requisitionId !== requisition.id) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const isTargetHead = await canActOnRequisitionForNode({ id: userId, systemRole: role }, requisition.targetOrgNodeId);
  const isRequestingHead = requisition.sectionEntry.orgNodeId
    ? await canActOnRequisitionForNode({ id: userId, systemRole: role }, requisition.sectionEntry.orgNodeId)
    : false;
  if (!isTargetHead && !isRequestingHead) {
    return NextResponse.json({ error: 'You are not responsible for either unit involved in this requisition.' }, { status: 403 });
  }
  if (requisition.sectionEntry.workPlan?.workDistribution?.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'That roster is published and locked.' }, { status: 423 });
  }

  await prisma.workDistributionWorker.delete({ where: { id: params.workerRowId } });
  return NextResponse.json({ ok: true });
}
