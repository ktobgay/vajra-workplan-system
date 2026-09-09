import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canActOnRequisitionForNode } from '@/lib/org';

/**
 * Every worker currently assigned to *any* group in this requisition's
 * Work Distribution today, and exactly where — lets the dispatch picker
 * show "already at X" up front instead of the head only finding out after
 * an attempted dispatch fails with a generic 409 (same worker-visibility
 * fix as the Work Distribution page's own AddWorkerForm, applied here since
 * dispatching from a Manpower Requisition hits the exact same "one worker,
 * one group per day" constraint).
 */
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const requisition = await prisma.manpowerRequisition.findUnique({
    where: { id: params.id },
    select: { sectionEntry: { select: { workPlan: { select: { workDistribution: { select: { id: true } } } } } } },
  });
  const distId = requisition?.sectionEntry.workPlan?.workDistribution?.id;
  if (!distId) return NextResponse.json({});

  const rows = await prisma.workDistributionWorker.findMany({
    where: { workDistributionId: distId },
    select: {
      workerId: true,
      group: {
        select: {
          siteLocation: true,
          orgNode: { select: { name: true } },
          sourceEntry: { select: { topic: true, linkedTopic: { select: { name: true } }, orgNode: { select: { name: true } } } },
        },
      },
    },
  });
  // Site location & unit/section always reflect the *current* Agenda 2 entry,
  // not the group's own (possibly stale) snapshot — same live-derive as
  // GET /api/work-distributions/[id].
  const assignments: Record<string, { siteLocation: string; orgNodeName: string }> = {};
  for (const r of rows) {
    const g = r.group;
    const liveTopic = g.sourceEntry ? g.sourceEntry.linkedTopic?.name ?? g.sourceEntry.topic ?? '' : null;
    assignments[r.workerId] = {
      siteLocation: g.sourceEntry ? liveTopic || '' : g.siteLocation,
      orgNodeName: (g.sourceEntry?.orgNode || g.orgNode).name,
    };
  }
  return NextResponse.json(assignments);
}

/**
 * Fulfill a Manpower Requisition by dispatching a named worker from the
 * target unit's own roster onto the requesting unit's Work Distribution
 * group for that same day — same real dispatch as adding a worker directly
 * on the Work Distribution page, just performed by the *target* unit's head
 * instead of the group's own head, and tagged with requisitionId so
 * fulfilled/remaining quantity can always be read live off how many workers
 * have actually been dispatched (see the GET route's computed status).
 *
 * If the requesting unit hasn't created its Work Distribution group for
 * this Agenda 2 entry yet, it's created here on demand — same
 * derive-from-entry shape as POST /api/work-distributions/[id]/groups.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const { workerId } = await req.json();
  if (!workerId) return NextResponse.json({ error: 'workerId is required' }, { status: 400 });

  const requisition = await prisma.manpowerRequisition.findUnique({
    where: { id: params.id },
    include: {
      sectionEntry: {
        select: {
          id: true,
          orgNodeId: true,
          topic: true,
          discussionPoints: true,
          workPlan: { select: { workDistribution: { select: { id: true, status: true } } } },
        },
      },
      fulfillments: { select: { id: true } },
    },
  });
  if (!requisition) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const isAllowed = await canActOnRequisitionForNode({ id: userId, systemRole: role }, requisition.targetOrgNodeId);
  if (!isAllowed) {
    return NextResponse.json(
      { error: 'You are not the head responsible for this unit. Admin does not get a blanket bypass for requisitions outside their own unit.' },
      { status: 403 }
    );
  }

  const dist = requisition.sectionEntry.workPlan?.workDistribution;
  if (!dist) {
    return NextResponse.json({ error: "The requesting unit's Work Distribution roster for that day doesn't exist." }, { status: 400 });
  }
  if (dist.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'That roster is published and locked.' }, { status: 423 });
  }

  const worker = await prisma.worker.findUnique({ where: { id: workerId }, select: { dailyWage: true } });
  if (!worker) return NextResponse.json({ error: 'Worker not found.' }, { status: 404 });

  const existingInDistribution = await prisma.workDistributionWorker.findUnique({
    where: { workDistributionId_workerId: { workDistributionId: dist.id, workerId } },
    include: { group: { select: { siteLocation: true, orgNode: { select: { name: true } } } } },
  });
  if (existingInDistribution) {
    return NextResponse.json(
      { error: `This worker is already assigned to "${existingInDistribution.group.siteLocation}" (${existingInDistribution.group.orgNode.name}) today.` },
      { status: 409 }
    );
  }

  let group = await prisma.workDistributionGroup.findUnique({ where: { sourceEntryId: requisition.sectionEntry.id } });
  if (!group) {
    const groupCount = await prisma.workDistributionGroup.count({ where: { workDistributionId: dist.id } });
    group = await prisma.workDistributionGroup.create({
      data: {
        workDistributionId: dist.id,
        orgNodeId: requisition.sectionEntry.orgNodeId!,
        siteLocation: requisition.sectionEntry.topic || '',
        remarks: requisition.sectionEntry.discussionPoints,
        sourceEntryId: requisition.sectionEntry.id,
        createdByUserId: userId,
        order: groupCount,
      },
    });
  }

  const workerCount = await prisma.workDistributionWorker.count({ where: { groupId: group.id } });
  const row = await prisma.workDistributionWorker
    .create({
      data: {
        groupId: group.id,
        workDistributionId: dist.id,
        workerId,
        order: workerCount,
        wage: worker.dailyWage ?? null,
        requisitionId: requisition.id,
      },
      include: { worker: { select: { id: true, name: true, designation: true } } },
    })
    .catch(() => null);

  if (!row) {
    return NextResponse.json({ error: 'This worker is already assigned somewhere today.' }, { status: 409 });
  }
  return NextResponse.json(row, { status: 201 });
}
