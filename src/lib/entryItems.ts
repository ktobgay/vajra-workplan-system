// Agenda 2 work items — each discussion point with its own manpower (see
// SectionEntryItem). Pure — safe for client code.

// `id` is set for an item that already exists, so saving keeps it (and any
// roster workers put on it) instead of replacing it.
// `weeklyItemId` links an item picked from a Weekly Plan item.
export type EntryItemInput = { id?: string; text: string; manpowerLines: string[]; weeklyItemId?: string | null };

/** Cleans items from a request body; blank rows are dropped, manpower needs a work item. */
export function parseEntryItems(raw: unknown): { items: EntryItemInput[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: 'items must be a list.' };
  const items = raw
    .map((r: any) => ({
      ...(typeof r?.id === 'string' && r.id ? { id: r.id as string } : {}),
      weeklyItemId: typeof r?.weeklyItemId === 'string' && r.weeklyItemId ? (r.weeklyItemId as string) : null,
      text: String(r?.text ?? '').trim(),
      manpowerLines: Array.isArray(r?.manpowerLines) ? r.manpowerLines.map((m: unknown) => String(m).trim()).filter(Boolean) : [],
    }))
    .filter((i) => i.text || i.manpowerLines.length > 0);
  if (items.some((i) => !i.text)) return { error: 'Each work item needs a description before its manpower.' };
  return { items };
}

/** The entry-level fields everything outside the Work Plan reads — the union of its items. */
export function flattenEntryItems(items: EntryItemInput[]) {
  return { discussionPoints: items.map((i) => i.text), manpowerLines: items.flatMap((i) => i.manpowerLines) };
}

/**
 * An entry's work items — its real ones, or (for an entry from before
 * per-item entry) its discussion points as items with all of its old manpower
 * under the first one, so it can be edited in the new shape.
 */
export function itemsOrLegacy(entry: { items: EntryItemInput[]; discussionPoints: string[]; manpowerLines: string[] }): EntryItemInput[] {
  if (entry.items.length > 0) return entry.items.map((i) => ({ id: i.id, text: i.text, manpowerLines: [...i.manpowerLines], weeklyItemId: i.weeklyItemId ?? null }));
  const texts = entry.discussionPoints.length > 0 ? entry.discussionPoints : entry.manpowerLines.length > 0 ? [''] : [];
  return texts.map((text, i) => ({ text, manpowerLines: i === 0 ? [...entry.manpowerLines] : [] }));
}
