import { prisma } from './prisma';

/**
 * Checks a work item picked for a roster worker: it must be one of the work
 * items of the group's own Agenda 2 entry. '' / null clears the choice.
 * Returns the id to store, or an error message.
 */
export async function resolveGroupWorkItem(groupId: string, raw: unknown): Promise<{ id: string | null } | { error: string }> {
  if (raw === null || raw === '' || raw === undefined) return { id: null };
  if (typeof raw !== 'string') return { error: 'Invalid work item.' };
  const item = await prisma.sectionEntryItem.findFirst({
    where: { id: raw, entry: { workDistributionGroup: { id: groupId } } },
    select: { id: true },
  });
  if (!item) return { error: "That work item isn't part of this group's work." };
  return { id: item.id };
}
