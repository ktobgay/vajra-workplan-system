import { prisma } from '@/lib/prisma';

/**
 * Every Agenda 2 entry on the paired Work Plan gets its Work Distribution
 * group automatically — no "Add group" step. Runs when the roster is opened;
 * a published (locked) roster is left alone.
 */
export async function ensureGroupsForPlanEntries(workDistributionId: string): Promise<void> {
  const dist = await prisma.workDistribution.findUnique({
    where: { id: workDistributionId },
    select: { id: true, status: true, workPlanId: true },
  });
  if (!dist || dist.status === 'PUBLISHED' || !dist.workPlanId) return;

  const missing = await prisma.sectionEntry.findMany({
    where: {
      workPlanId: dist.workPlanId,
      section: 'WORK_DISTRIBUTION',
      orgNodeId: { not: null },
      workDistributionGroup: null,
    },
    orderBy: { order: 'asc' },
    include: { linkedTopic: { select: { name: true } } },
  });
  if (missing.length === 0) return;

  const count = await prisma.workDistributionGroup.count({ where: { workDistributionId: dist.id } });
  await prisma.workDistributionGroup.createMany({
    data: missing.map((e, i) => ({
      workDistributionId: dist.id,
      orgNodeId: e.orgNodeId!,
      siteLocation: e.linkedTopic?.name ?? e.topic ?? '',
      remarks: e.discussionPoints,
      sourceEntryId: e.id,
      createdByUserId: e.createdByUserId,
      order: count + i,
    })),
    skipDuplicates: true,
  });
}
