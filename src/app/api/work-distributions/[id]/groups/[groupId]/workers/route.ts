import { NextResponse } from 'next/server';
import { isHalfDay } from '@/lib/dailyAttendance';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode, getGroupOrgNodeId } from '@/lib/org';
import { resolveGroupWork } from '@/lib/groupWorkItem';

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

  const body = await req.json();
  // One worker (workerId) or several at once (workerIds).
  const workerIds: string[] = Array.isArray(body.workerIds)
    ? Array.from(new Set<string>(body.workerIds.filter((x: unknown) => typeof x === 'string' && x)))
    : body.workerId
      ? [body.workerId]
      : [];
  if (workerIds.length === 0) return NextResponse.json({ error: 'workerId is required' }, { status: 400 });
  // Which work (work item or requisition) of this group they're on (optional).
  const work = await resolveGroupWork(params.groupId, body.work);
  if ('error' in work) return NextResponse.json({ error: work.error }, { status: 400 });
  const workCols = work;
  const distDate = dist.distributionDate;
  const nodeId = groupOrgNodeId;

  const added: any[] = [];
  const errors: string[] = [];
  for (const workerId of workerIds) {
    const result = await addOne(workerId);
    if ('error' in result) errors.push(result.error);
    else added.push(result.row);
  }
  if (added.length === 0) return NextResponse.json({ error: errors.join(' ') }, { status: 409 });
  if (workerIds.length === 1 && body.workerId) return NextResponse.json(added[0], { status: 201 });
  return NextResponse.json({ added: added.length, errors }, { status: 201 });

  async function addOne(workerId: string): Promise<{ row: any } | { error: string }> {
    const who = async () => (await prisma.worker.findUnique({ where: { id: workerId }, select: { name: true } }))?.name ?? 'This worker';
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
      return { error: `${await who()} is already assigned to "${liveSiteLocation}" today.` };
    }

    // A worker reserved (and accepted) for another unit that day stays with them.
    const reservation = await prisma.workerReservation.findFirst({
      where: { workerId, date: distDate, status: 'ACCEPTED', forOrgNodeId: { not: nodeId } },
      include: { forOrgNode: { select: { name: true } } },
    });
    if (reservation) return { error: `${await who()} is reserved for ${reservation.forOrgNode.name} on this day.` };

    const worker = await prisma.worker.findUnique({ where: { id: workerId }, select: { dailyWage: true, otNormalWage: true, otOddWage: true } });
    if (!worker) return { error: 'Worker not found.' };

    const count = await prisma.workDistributionWorker.count({ where: { groupId: params.groupId } });
    const halfDay = await isHalfDay(workerId, distDate);
    const row = await prisma.workDistributionWorker
      .create({
        data: {
          groupId: params.groupId,
          workDistributionId: params.id,
          workerId,
          onLeave: !!body.onLeave,
          halfDay,
          order: count,
          entryItemId: workCols.entryItemId,
          workRequisitionId: workCols.workRequisitionId,
          wage: worker.dailyWage ?? null,
          otNormalWage: worker.otNormalWage ?? null,
          otOddWage: worker.otOddWage ?? null,
        },
        include: { worker: true },
      })
      .catch(() => null);
    if (!row) return { error: `${await who()} is already in this group.` };
    return { row };
  }
}
