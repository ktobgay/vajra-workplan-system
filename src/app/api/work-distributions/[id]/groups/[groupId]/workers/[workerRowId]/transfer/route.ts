import { NextResponse } from 'next/server';
import { isHalfDay } from '@/lib/dailyAttendance';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode, getGroupOrgNodeId } from '@/lib/org';

/**
 * Day-end ad-hoc move: the worker spent part of the day at another site. The
 * sending head sets the Hours column to the hours worked at their own site;
 * whatever is left of the 8-hour day goes to the chosen group. The worker's
 * daily wage stays 1 in total across every site. The new row is
 * PENDING (costs nothing) until the receiving group's head accepts it, unless
 * the sender is also that head (or Admin/Director), in which case it's accepted
 * straight away.
 */
export async function POST(req: Request, { params }: { params: { id: string; groupId: string; workerRowId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (dist.status === 'PUBLISHED') return NextResponse.json({ error: 'Roster is published and locked.' }, { status: 423 });

  const user = { id: (session.user as any).id, systemRole: (session.user as any).role };
  const fromOrgNodeId = await getGroupOrgNodeId(params.groupId);
  if (!fromOrgNodeId) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const row = await prisma.workDistributionWorker.findUnique({
    where: { id: params.workerRowId },
    include: { requisition: { select: { targetOrgNodeId: true } } },
  });
  if (!row || row.groupId !== params.groupId) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  // The group's head — or, for a worker dispatched here on a requisition, the
  // head of the worker's own (dispatching) unit.
  const isOriginHead = row.requisition ? await canUserFillNode(user, row.requisition.targetOrgNodeId) : false;
  if (!isOriginHead && !(await canUserFillNode(user, fromOrgNodeId))) {
    return NextResponse.json({ error: 'You are not the head responsible for this unit/section.' }, { status: 403 });
  }
  if (row.transferStatus === 'PENDING') {
    return NextResponse.json({ error: 'This move is still waiting for the receiving head to accept it.' }, { status: 409 });
  }

  const body = await req.json();
  const { toGroupId } = body;
  // OT at the other site: optional OT hours the sender already knows (the
  // receiving head can enter or correct them too).
  const otHours = body.otHours === undefined || body.otHours === null || body.otHours === '' ? null : Number(body.otHours);
  if (otHours != null && (!Number.isFinite(otHours) || otHours < 0)) {
    return NextResponse.json({ error: 'OT hours must be 0 or more.' }, { status: 400 });
  }
  if (!toGroupId || toGroupId === params.groupId) {
    return NextResponse.json({ error: 'Pick a different group to send the worker to.' }, { status: 400 });
  }
  const allRows = await prisma.workDistributionWorker.findMany({
    where: { workDistributionId: params.id, workerId: row.workerId },
    select: { share: true, halfDay: true },
  });
  const used = allRows.reduce((n, r) => n + r.share * (r.halfDay ? 0.5 : 1), 0);
  // Marked Half Day in Daily Attendance: the day is 4 hours, not 8.
  const dayShare = (await isHalfDay(row.workerId, dist.distributionDate)) ? 0.5 : 1;
  // The rest of the 8-hour day goes there; nothing left (or "OT only") means
  // the worker did only overtime at that site — a line with 0 regular hours.
  const amount = body.otOnly ? 0 : Math.max(0, Math.round((dayShare - used) * 10000) / 10000);

  const toGroup = await prisma.workDistributionGroup.findUnique({ where: { id: toGroupId } });
  if (!toGroup || toGroup.workDistributionId !== params.id) {
    return NextResponse.json({ error: 'That group is not part of this distribution.' }, { status: 404 });
  }

  const already = await prisma.workDistributionWorker.findUnique({
    where: { groupId_workerId: { groupId: toGroupId, workerId: row.workerId } },
  });
  if (already) {
    return NextResponse.json({ error: 'This worker already has a line in that group.' }, { status: 409 });
  }

  const toOrgNodeId = await getGroupOrgNodeId(toGroupId);
  const autoAccept = toOrgNodeId ? await canUserFillNode(user, toOrgNodeId) : false;
  const count = await prisma.workDistributionWorker.count({ where: { groupId: toGroupId } });

  const created = await prisma.workDistributionWorker.create({
      data: {
        groupId: toGroupId,
        workDistributionId: params.id,
        workerId: row.workerId,
        order: count,
        wage: row.wage,
        otNormalWage: row.otNormalWage,
        otOddWage: row.otOddWage,
        share: amount,
        otHours,
        transferFromGroupId: params.groupId,
        transferStatus: autoAccept ? 'ACCEPTED' : 'PENDING',
      },
  });
  return NextResponse.json(created, { status: 201 });
}
