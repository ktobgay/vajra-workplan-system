import { prisma } from './prisma';

/**
 * Checks the work picked for a roster worker ('item:<id>' or 'req:<id>', see
 * workOptions.ts): a work item of the group's own Agenda 2 entry, or one of
 * that entry's manpower requisitions. '' / null clears it. Returns the two
 * columns to store, or an error message.
 */
export async function resolveGroupWork(
  groupId: string,
  raw: unknown
): Promise<{ entryItemId: string | null; workRequisitionId: string | null } | { error: string }> {
  if (raw === null || raw === '' || raw === undefined) return { entryItemId: null, workRequisitionId: null };
  if (typeof raw !== 'string') return { error: 'Invalid work item.' };
  const [kind, id] = [raw.slice(0, raw.indexOf(':')), raw.slice(raw.indexOf(':') + 1)];
  if (kind === 'item' && id) {
    const item = await prisma.sectionEntryItem.findFirst({ where: { id, entry: { workDistributionGroup: { id: groupId } } }, select: { id: true } });
    if (item) return { entryItemId: item.id, workRequisitionId: null };
  }
  if (kind === 'req' && id) {
    const req = await prisma.manpowerRequisition.findFirst({
      where: { id, driverVehicleId: null, sectionEntry: { workDistributionGroup: { id: groupId } } },
      select: { id: true },
    });
    if (req) return { entryItemId: null, workRequisitionId: req.id };
  }
  return { error: "That work item isn't part of this group's work." };
}

/** Ids of the work items of a group's own Agenda 2 entry (none for a group with no entry). */
export async function groupWorkItemIds(groupId: string): Promise<string[]> {
  const items = await prisma.sectionEntryItem.findMany({ where: { entry: { workDistributionGroup: { id: groupId } } }, select: { id: true } });
  return items.map((i) => i.id);
}
