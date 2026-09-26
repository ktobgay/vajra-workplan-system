// Same as the Work Plan's Agenda 2: a head sees only their own unit's
// groups. The one exception is another unit's group holding workers this
// head dispatched there by requisition — they still fill those workers'
// pay, so that group shows with just those workers and none of its tools.
export function groupsVisibleToHead<
  G extends { orgNodeId: string; workers: { requisition: { targetOrgNodeId: string } | null }[]; tools: unknown[] },
>(groups: G[], myNodeIds: Set<string>): (G & { dispatchedOnly: boolean })[] {
  return groups.flatMap<G & { dispatchedOnly: boolean }>((g) => {
    if (myNodeIds.has(g.orgNodeId)) return [{ ...g, dispatchedOnly: false }];
    const mine = g.workers.filter((w) => w.requisition && myNodeIds.has(w.requisition.targetOrgNodeId));
    return mine.length > 0 ? [{ ...g, workers: mine, tools: [], dispatchedOnly: true }] : [];
  });
}
