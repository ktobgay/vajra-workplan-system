import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode, getGroupOrgNodeId } from '@/lib/org';

/**
 * Day-end ad-hoc move: the head of the group a worker was planned at sends
 * all (or a share) of that worker's day to another group, because that's where
 * they actually worked. The worker's daily wage stays 1 in total — the sender's
 * row gives up `share`, the receiving group's new row takes it. The new row is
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
  if (!(await canUserFillNode(user, fromOrgNodeId))) {
    return NextResponse.json({ error: 'You are not the head responsible for this unit/section.' }, { status: 403 });
  }

  const row = await prisma.workDistributionWorker.findUnique({ where: { id: params.workerRowId } });
  if (!row || row.groupId !== params.groupId) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (row.transferStatus === 'PENDING') {
    return NextResponse.json({ error: 'This move is still waiting for the receiving head to accept it.' }, { status: 409 });
  }

  const { toGroupId, share } = await req.json();
  if (!toGroupId || toGroupId === params.groupId) {
    return NextResponse.json({ error: 'Pick a different group to send the worker to.' }, { status: 400 });
  }
  const amount = share === undefined || share === null || share === '' ? row.share : Number(share);
  if (!(amount > 0) || amount > row.share + 1e-9) {
    return NextResponse.json({ error: `Share must be more than 0 and at most ${Number(row.share.toFixed(3))} of a day.` }, { status: 400 });
  }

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

  const [, created] = await prisma.$transaction([
    prisma.workDistributionWorker.update({ where: { id: row.id }, data: { share: Math.max(0, row.share - amount) } }),
    prisma.workDistributionWorker.create({
      data: {
        groupId: toGroupId,
        workDistributionId: params.id,
        workerId: row.workerId,
        order: count,
        wage: row.wage,
        otNormalWage: row.otNormalWage,
        otOddWage: row.otOddWage,
        share: amount,
        transferFromGroupId: params.groupId,
        transferStatus: autoAccept ? 'ACCEPTED' : 'PENDING',
      },
    }),
  ]);
  return NextResponse.json(created, { status: 201 });
}
