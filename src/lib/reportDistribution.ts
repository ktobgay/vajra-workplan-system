import { prisma } from './prisma';
import { backfillMissingWages } from './backfillWages';
import { workDescriptionWithPurposes } from './requisitionPurpose';
import { driverAsPayRow, plannedDriversByGroup } from './plannedDrivers';

/**
 * One day's Work Distribution as the Daily Work Report counts it: only people
 * who cost something at each site, with Mechanical's planned drivers added.
 */
export async function loadReportDistribution(id: string) {
  // Blank pay rates on roster rows are taken from Master Data.
  await backfillMissingWages();

  const dist = await prisma.workDistribution.findUnique({
    where: { id: id },
    include: {
      workPlan: { include: { sods: { include: { user: true } } } },
      groups: {
        orderBy: { order: 'asc' },
        include: {
          orgNode: { select: { id: true, name: true } },
          workers: {
            where: {
              onLeave: false,
              AND: [
                { OR: [{ share: { gt: 0 } }, { otHours: { gt: 0 } }] }, // an OT-only line at another site still costs
                { OR: [{ transferStatus: null }, { transferStatus: 'ACCEPTED' }] },
              ],
            },
            include: {
              worker: true,
              entryItem: { select: { text: true } },
              workRequisition: { select: { purpose: true } },
              requisition: { select: { targetOrgNodeId: true, targetOrgNode: { select: { name: true } } } },
            },
          },
          sourceEntry: {
            select: {
              topic: true,
              linkedTopic: { select: { name: true } },
              discussionPoints: true,
              manpowerLines: true,
              orgNode: { select: { id: true, name: true } },
              // Manpower requisitions' "For" — used as the work description
              // when the Work Plan's own Work Description was left blank.
              manpowerRequisitions: { where: { driverVehicleId: null }, orderBy: { order: 'asc' }, select: { purpose: true } },
            },
          },
        },
      },
      generalAdminCosts: { orderBy: { order: 'asc' } },
      inventoryExpenseEntries: true,
      capitalExpenditureMaterials: { orderBy: { order: 'asc' } },
    },
  });
  if (!dist) return null;

  // Drivers named as labour in a group also print in that group with their
  // day-end hours/OT; the PIU section still lists every role in full.
  const plannedDrivers = await plannedDriversByGroup(dist.groups as any);

  // Site location & remarks always reflect the current Agenda 2 entry.
  dist.groups = dist.groups.map((g) => {
    const liveTopic = g.sourceEntry ? g.sourceEntry.linkedTopic?.name ?? g.sourceEntry.topic ?? '' : null;
    return {
      ...g,
      siteLocation: g.sourceEntry ? liveTopic || '' : g.siteLocation,
      remarks: g.sourceEntry
        ? workDescriptionWithPurposes(g.sourceEntry.discussionPoints, g.sourceEntry.manpowerRequisitions.map((r) => r.purpose))
        : g.remarks,
      workers: [...g.workers, ...(plannedDrivers.get(g.id) ?? []).map(driverAsPayRow)],
    };
  }) as any;

  return dist;
}
