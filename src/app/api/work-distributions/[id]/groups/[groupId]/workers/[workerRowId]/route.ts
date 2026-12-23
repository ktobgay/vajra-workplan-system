import { NextResponse } from 'next/server';
import { isHalfDay } from '@/lib/dailyAttendance';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode, getGroupOrgNodeId } from '@/lib/org';
import { REGULAR_DAY_HOURS, parseOtParts } from '@/lib/otWages';
import { resolveGroupWork } from '@/lib/groupWorkItem';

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

/** Deletes an ad-hoc move row. The sender's own Hours are what they entered,
 * so nothing is handed back — they can raise them again if needed. */
async function removeTransferRow(row: { id: string }) {
  await prisma.workDistributionWorker.delete({ where: { id: row.id } });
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
    // A worker dispatched here on a requisition can also be marked on leave by
    // their own (dispatching) unit's head.
    if (!isGroupHead && !isOriginHead) {
      return NextResponse.json({ error: 'You are not the head responsible for this unit/section.' }, { status: 403 });
    }
    data.onLeave = !!body.onLeave;
  }

  // Which work item the worker is on — the group's own head decides.
  if (body.work !== undefined) {
    if (!isGroupHead) {
      return NextResponse.json({ error: 'You are not the head responsible for this unit/section.' }, { status: 403 });
    }
    const work = await resolveGroupWork(params.groupId, body.work);
    if ('error' in work) return NextResponse.json({ error: work.error }, { status: 400 });
    data.entryItemId = work.entryItemId;
    data.workRequisitionId = work.workRequisitionId;
  }

  // Wage and OT rates come from Master Data only — never edited per day.
  if (body.wage !== undefined || body.otNormalWage !== undefined || body.otOddWage !== undefined) {
    return NextResponse.json({ error: 'Wages and OT rates are changed in Master Data, not in Work Distribution.' }, { status: 400 });
  }

  const otParts = parseOtParts(body);
  if (typeof otParts === 'string') return NextResponse.json({ error: otParts }, { status: 400 });
  const payFieldsTouched = body.otHours !== undefined || otParts !== undefined || body.halfDay !== undefined || body.hours !== undefined;
  if (payFieldsTouched) {
    const canEditPay = ctx.row.requisitionId ? isOriginHead : isGroupHead;
    if (!canEditPay) {
      return NextResponse.json(
        {
          error: ctx.row.requisitionId
            ? "Only this worker's own dispatching unit head can enter their OT or half-day."
            : 'You are not the head responsible for this unit/section.',
        },
        { status: 403 }
      );
    }
    if (otParts) {
      data.otHours = otParts.otHours;
      data.otOddHours = otParts.otOddHours;
    } else if (body.otHours !== undefined) {
      // Total only (legacy callers) — the automatic Normal/Odd split applies.
      data.otHours = body.otHours === '' || body.otHours == null ? null : Number(body.otHours);
      data.otOddHours = null;
    }
    if (body.halfDay !== undefined) data.halfDay = !!body.halfDay;
    // Regular hours worked at this site: 8 h = the full daily wage. Across all
    // of the worker's sites that day it can't go past 8 h.
    if (body.hours !== undefined) {
      const h = Number(body.hours);
      if (body.hours === '' || !Number.isFinite(h) || h < 0) {
        return NextResponse.json({ error: 'Hours must be 0 or more.' }, { status: 400 });
      }
      const others = await prisma.workDistributionWorker.findMany({
        where: { workDistributionId: params.id, workerId: ctx.row.workerId, id: { not: ctx.row.id } },
        select: { share: true, halfDay: true },
      });
      const otherHours = others.reduce((n, o) => n + o.share * (o.halfDay ? 0.5 : 1) * REGULAR_DAY_HOURS, 0);
      // Marked Half Day in Daily Attendance: 4 hours that day, not 8.
      const dist = await prisma.workDistribution.findUnique({ where: { id: params.id }, select: { distributionDate: true } });
      const dayHours = dist && (await isHalfDay(ctx.row.workerId, dist.distributionDate)) ? REGULAR_DAY_HOURS / 2 : REGULAR_DAY_HOURS;
      const max = Math.max(0, dayHours - otherHours);
      if (h > max + 1e-9) {
        return NextResponse.json(
          {
            error:
              otherHours > 0
                ? `At most ${Math.round(max * 100) / 100} h here — this worker already has ${Math.round(otherHours * 100) / 100} h at another site (${dayHours} h a day in total).`
                : dayHours < REGULAR_DAY_HOURS
                  ? `This worker is on Half Day, so regular hours can't be more than ${dayHours} — put the extra under OT Hrs.`
                  : `Regular hours can't be more than ${REGULAR_DAY_HOURS} — put the extra under OT Hrs.`,
          },
          { status: 400 }
        );
      }
      data.share = Math.round((h / REGULAR_DAY_HOURS) * 10000) / 10000;
      data.halfDay = false;
    }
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
  // The dispatching unit's head may take back a worker they sent on a requisition.
  const originOrgNodeId = ctx.row.requisition?.targetOrgNodeId;
  const isOriginHead = originOrgNodeId ? await canUserFillNode({ id: userId, systemRole: role }, originOrgNodeId) : false;
  // The sender may also cancel a move they made.
  let isSenderHead = false;
  if (ctx.row.transferFromGroupId) {
    const senderNodeId = await getGroupOrgNodeId(ctx.row.transferFromGroupId);
    isSenderHead = senderNodeId ? await canUserFillNode({ id: userId, systemRole: role }, senderNodeId) : false;
  }
  if (!isGroupHead && !isSenderHead && !isOriginHead) {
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
