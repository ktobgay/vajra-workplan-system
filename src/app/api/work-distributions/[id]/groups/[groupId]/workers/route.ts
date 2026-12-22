import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode, getGroupOrgNodeId } from '@/lib/org';
import { resolveGroupWorkItem } from '@/lib/groupWorkItem';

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

  const { workerId, onLeave, entryItemId } = await req.json();
  if (!workerId) return NextResponse.json({ error: 'workerId is required' }, { status: 400 });
  // Which work item of this group the worker is on (optional).
  const item = await resolveGroupWorkItem(params.groupId, entryItemId);
  if ('error' in item) return NextResponse.json({ error: item.error }, { status: 400 });

  const existingInDistribution = await prisma.workDistributionWorker.findFirst({
    where: { workDistributionId: params.id, workerId, share: { gt: 0 } },
    include: { group: { select: { siteLocation: true, sourceEntry: { select: { topic: true, linkedTopic: { select: { name: true } } } } } } },
  });
  if (existingInDistribution) {
    // Live-derive the site name the same way GET /api/work-distributions/[id]
    // does — the group's own siteLocation can be a stale snapshot once its
    // Agenda 2 entry's Topic/Section is reassigned.
    const g = existingInDistribution.group;
    const liveSiteLocation = g.sourceEntry ? g.sourceEntry.linkedTopic?.name ?? g.sourceEntry.topic ?? '' : g.siteLocation;
    return NextResponse.json(
      { error: `This worker is already assigned to "${liveSiteLocation}" today.` },
      { status: 409 }
    );
  }

  // A worker reserved (and accepted) for another unit that day stays with them.
  const reservation = await prisma.workerReservation.findFirst({
    where: { workerId, date: dist.distributionDate, status: 'ACCEPTED', forOrgNodeId: { not: groupOrgNodeId } },
    include: { forOrgNode: { select: { name: true } } },
  });
  if (reservation) {
    return NextResponse.json({ error: `This worker is reserved for ${reservation.forOrgNode.name} on this day.` }, { status: 409 });
  }

  const worker = await prisma.worker.findUnique({ where: { id: workerId }, select: { dailyWage: true, otNormalWage: true, otOddWage: true } });

  const count = await prisma.workDistributionWorker.count({ where: { groupId: params.groupId } });
  const row = await prisma.workDistributionWorker
    .create({
      data: {
        groupId: params.groupId,
        workDistributionId: params.id,
        workerId,
        onLeave: !!onLeave,
        order: count,
        entryItemId: item.id,
        wage: worker?.dailyWage ?? null,
        otNormalWage: worker?.otNormalWage ?? null,
        otOddWage: worker?.otOddWage ?? null,
      },
      include: { worker: true },
    })
    .catch(() => null);

  if (!row) return NextResponse.json({ error: 'This worker is already in this group.' }, { status: 409 });
  return NextResponse.json(row, { status: 201 });
}
