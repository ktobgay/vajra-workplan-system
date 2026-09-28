const key = (s: string) => s.trim().toLowerCase();

function requiredByLabel(lines: string[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const line of lines) {
    const m = /^(.*?)\s*\((\d+)\)\s*$/.exec(line.trim());
    if (m) totals.set(key(m[1]), (totals.get(key(m[1])) ?? 0) + parseInt(m[2], 10));
  }
  return totals;
}

/**
 * How many of each manpower requisition on one Agenda 2 entry are actually
 * met by its Work Distribution group — without counting any worker twice.
 * A worker dispatched for a requisition (requisitionId) counts for that one
 * only. A worker in the group without that tag (e.g. carried over by
 * duplicating the plan, which doesn't keep the tag) counts only if the group
 * has more of that designation than the entry's own Manpower Required asks
 * for, and that surplus is handed out once, oldest requisition first — so
 * two requisitions for the same type (different purposes) no longer both
 * claim the same person.
 */
export function allocateRequisitionFulfilment(
  requisitions: { id: string; quantity: number; manpowerLabel: string; createdAt: Date }[],
  workers: { requisitionId: string | null; designation: string }[],
  entryManpowerLines: string[]
): Map<string, number> {
  const ownRequired = requiredByLabel(entryManpowerLines);
  const surplusByLabel = new Map<string, number>();
  for (const w of workers) {
    if (w.requisitionId) continue;
    surplusByLabel.set(key(w.designation), (surplusByLabel.get(key(w.designation)) ?? 0) + 1);
  }
  for (const [label, count] of surplusByLabel) surplusByLabel.set(label, Math.max(count - (ownRequired.get(label) ?? 0), 0));

  const result = new Map<string, number>();
  for (const r of [...requisitions].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const tagged = workers.filter((w) => w.requisitionId === r.id).length;
    const label = key(r.manpowerLabel);
    const fromSurplus = Math.min(Math.max(r.quantity - tagged, 0), surplusByLabel.get(label) ?? 0);
    surplusByLabel.set(label, (surplusByLabel.get(label) ?? 0) - fromSurplus);
    result.set(r.id, tagged + fromSurplus);
  }
  return result;
}
