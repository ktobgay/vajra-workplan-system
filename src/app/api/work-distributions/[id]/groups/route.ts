import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode } from '@/lib/org';
import { addGroupDriver } from '@/lib/groupDriver';

/**
 * Who may add a Work Distribution group: the resolved head of the source
 * entry's orgNode (unit head, or covering section/division head — same rule
 * as Agenda 2, see src/lib/org.ts), or Admin/Director.
 *
 * A group is always pulled from one of the paired Work Plan's Agenda 2
 * (WORK_DISTRIBUTION) entries — the client sends `sourceEntryId` only; site
 * location, remarks, and orgNodeId are derived server-side from that entry
 * so they can never drift from what the head wrote in the Work Plan.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (dist.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Roster is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
  }

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const body = await req.json();
  const { sourceEntryId, outOfArea } = body;
  const driverVehicleIds: string[] = Array.isArray(body.driverVehicleIds) ? body.driverVehicleIds.filter(Boolean) : [];

  if (!sourceEntryId) return NextResponse.json({ error: 'sourceEntryId is required' }, { status: 400 });

  const entry = await prisma.sectionEntry.findUnique({
    where: { id: sourceEntryId },
    include: { orgNode: true, linkedTopic: { select: { name: true } } },
  });
  if (!entry || entry.section !== 'WORK_DISTRIBUTION' || entry.workPlanId !== dist.workPlanId || !entry.orgNodeId) {
    return NextResponse.json(
      { error: 'That entry is not a valid Agenda 2 item on this roster\'s paired Work Plan.' },
      { status: 400 }
    );
  }

  const isAllowed = await canUserFillNode({ id: userId, systemRole: role }, entry.orgNodeId);
  if (!isAllowed) {
    return NextResponse.json(
      { error: 'You are not the head responsible for this unit/section, and are not Admin/Director.' },
      { status: 403 }
    );
  }

  const count = await prisma.workDistributionGroup.count({ where: { workDistributionId: params.id } });
  const group = await prisma.workDistributionGroup
    .create({
      data: {
        workDistributionId: params.id,
        orgNodeId: entry.orgNodeId,
        siteLocation: entry.topic || '',
        remarks: entry.discussionPoints,
        outOfArea: !!outOfArea,
        sourceEntryId: entry.id,
        createdByUserId: userId,
        order: count,
      },
    })
    .catch(() => null);

  if (!group) {
    return NextResponse.json({ error: 'A group for that Agenda 2 entry already exists.' }, { status: 409 });
  }

  // Mechanical's own groups get the driver straight away; anyone else's
  // becomes a requisition to Mechanical's head.
  for (const driverVehicleId of driverVehicleIds) {
    const failed = await addGroupDriver(
      { id: group.id, orgNodeId: entry.orgNodeId, sourceEntryId: entry.id, siteLocation: entry.linkedTopic?.name ?? entry.topic ?? '' },
      driverVehicleId,
      userId
    );
    if (failed) return NextResponse.json({ error: `Group added, but ${failed.error}` }, { status: failed.status });
  }

  return NextResponse.json(group, { status: 201 });
}
