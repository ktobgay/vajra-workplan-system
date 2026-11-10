import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode, getGroupOrgNodeId } from '@/lib/org';

/**
 * A worker dispatched here to fulfill another unit's Manpower Requisition
 * (see ManpowerRequisition/requisitionId) is still paid by their own
 * dispatching unit, not by the unit they're working under today — so pay
 * fields (wage/otHours/halfDay) stay controlled by the *origin* unit's head
 * (the requisition's targetOrgNodeId) even while the worker sits in another
 * unit's group. Attendance/dispatch fields (onLeave) stay with the group's
 * own head, same as any other worker — that's about managing today's
 * physical roster, which is the receiving unit's call. A normally-added
 * worker (no requisitionId) is entirely the group's own head's call, exactly
 * as before.
 */
async function loadContext(distId: string, groupId: string, workerRowId: string) {
  const dist = await prisma.workDistribution.findUnique({ where: { id: distId } });
  if (!dist) return { error: 'Not found', status: 404 } as const;
  if (dist.status === 'PUBLISHED') return { error: 'Roster is published and locked.', status: 423 } as const;

  const groupOrgNodeId = await getGroupOrgNodeId(groupId);
  if (!groupOrgNodeId) return { error: 'Not found', status: 404 } as const;

  const row = await prisma.workDistributionWorker.findUnique({
    where: { id: workerRowId },
    include: { requisition: { select: { targetOrgNodeId: true } } },
  });
  if (!row || row.groupId !== groupId) return { error: 'Not found', status: 404 } as const;

  return { ok: true, groupOrgNodeId, row } as const;
}

/** Deletes an ad-hoc move row and hands its share back to the sender's row. */
async function removeTransferRow(row: { id: string; workerId: string; share: number; transferFromGroupId: string | null }) {
  const ops: any[] = [];
  if (row.transferFromGroupId) {
    const source = await prisma.workDistributionWorker.findUnique({
      where: { groupId_workerId: { groupId: row.transferFromGroupId, workerId: row.workerId } },
    });
    if (source) {
      ops.push(prisma.workDistributionWorker.update({ where: { id: source.id }, data: { share: Math.min(1, source.share + row.share) } }));
    }
  }
  ops.push(prisma.workDistributionWorker.delete({ where: { id: row.id } }));
  await prisma.$transaction(ops);
}

export async function PATCH(req: Request, { params }: { params: { id: string; groupId: string; workerRowId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await loadContext(params.id, params.groupId, params.workerRowId);
  if ('error' in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const isGroupHead = await canUserFillNode({ id: userId, systemRole: role }, ctx.groupOrgNodeId);
  const originOrgNodeId = ctx.row.requisition?.targetOrgNodeId;
  const isOriginHead = originOrgNodeId ? await canUserFillNode({ id: userId, systemRole: role }, originOrgNodeId) : false;

  const body = await req.json();
  const data: Record<string, any> = {};

  // The receiving head's answer to an ad-hoc move sent to their group.
  if (body.transfer === 'accept' || body.transfer === 'reject') {
    if (!isGroupHead) {
      return NextResponse.json({ error: 'You are not the head responsible for this unit/section.' }, { status: 403 });
    }
    if (ctx.row.transferStatus !== 'PENDING') {
      return NextResponse.json({ error: 'There is no pending move to answer.' }, { status: 409 });
    }
    if (body.transfer === 'accept') {
      const accepted = await prisma.workDistributionWorker.update({ where: { id: ctx.row.id }, data: { transferStatus: 'ACCEPTED' } });
      return NextResponse.json(accepted);
    }
    await removeTransferRow(ctx.row);
    return NextResponse.json({ ok: true, rejected: true });
  }

  if (body.onLeave !== undefined) {
    if (!isGroupHead) {
      return NextResponse.json({ error: 'You are not the head responsible for this unit/section.' }, { status: 403 });
    }
    data.onLeave = !!body.onLeave;
  }

  const payFieldsTouched =
    body.wage !== undefined ||
    body.otNormalWage !== undefined ||
    body.otOddWage !== undefined ||
    body.otHours !== undefined ||
    body.halfDay !== undefined;
  if (payFieldsTouched) {
    const canEditPay = ctx.row.requisitionId ? isOriginHead : isGroupHead;
    if (!canEditPay) {
      return NextResponse.json(
        {
          error: ctx.row.requisitionId
            ? "Only this worker's own dispatching unit head can edit their wage, OT, or half-day."
            : 'You are not the head responsible for this unit/section.',
        },
        { status: 403 }
      );
    }
    if (body.wage !== undefined) data.wage = body.wage === '' || body.wage == null ? null : Number(body.wage);
    if (body.otNormalWage !== undefined) data.otNormalWage = body.otNormalWage === '' || body.otNormalWage == null ? null : Number(body.otNormalWage);
    if (body.otOddWage !== undefined) data.otOddWage = body.otOddWage === '' || body.otOddWage == null ? null : Number(body.otOddWage);
    if (body.otHours !== undefined) data.otHours = body.otHours === '' || body.otHours == null ? null : Number(body.otHours);
    if (body.halfDay !== undefined) data.halfDay = !!body.halfDay;
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  }

  const updated = await prisma.workDistributionWorker.update({
    where: { id: params.workerRowId },
    data,
  });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string; groupId: string; workerRowId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await loadContext(params.id, params.groupId, params.workerRowId);
  if ('error' in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const isGroupHead = await canUserFillNode({ id: userId, systemRole: role }, ctx.groupOrgNodeId);
  // The sender may also cancel a move they made.
  let isSenderHead = false;
  if (ctx.row.transferFromGroupId) {
    const senderNodeId = await getGroupOrgNodeId(ctx.row.transferFromGroupId);
    isSenderHead = senderNodeId ? await canUserFillNode({ id: userId, systemRole: role }, senderNodeId) : false;
  }
  if (!isGroupHead && !isSenderHead) {
    return NextResponse.json({ error: 'You are not the head responsible for this unit/section.' }, { status: 403 });
  }

  if (ctx.row.transferFromGroupId) {
    await removeTransferRow(ctx.row);
    return NextResponse.json({ ok: true });
  }

  // Removing a planned row that had handed shares to other groups would leave
  // those lines unbacked — clear them with it.
  await prisma.workDistributionWorker.deleteMany({
    where: { workDistributionId: params.id, workerId: ctx.row.workerId, transferFromGroupId: params.groupId },
  });
  await prisma.workDistributionWorker.delete({ where: { id: params.workerRowId } });
  return NextResponse.json({ ok: true });
}
