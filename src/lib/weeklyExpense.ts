import { prisma } from './prisma';
import { workerPay } from './otWages';
import { getOrgTree } from './org';
import { toolCost, type ToolRequisitionQty } from './toolRequisition';
import { driverAsPayRow, plannedDriversByGroup } from './plannedDrivers';
import { workDescriptionWithPurposes } from './requisitionPurpose';

// ---------------------------------------------------------------------------
// Weekly Expense Statement / Dashboard — aggregates the Daily Manpower &
// Materials Expense already recorded per Work Distribution group (see
// WorkDistributionWorker.wage/otHours and WorkDistributionGroupTool.rate)
// into a week-wise (Monday-Sunday) statement per division/section/unit, plus
// the summary figures the Admin/Director dashboard charts need. Nothing here
// is stored — it's all computed live from Work Distribution on every request.
// ---------------------------------------------------------------------------

export function mondayOf(d: Date): Date {
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + diff));
  return monday;
}

function addDays(d: Date, n: number) {
  return new Date(d.getTime() + n * 86400000);
}

type GroupCostInputs = {
  workers: { onLeave: boolean; wage: number | null; otNormalWage: number | null; otOddWage: number | null; otHours: number | null; otOddHours?: number | null; halfDay: boolean; share: number; transferStatus: string | null }[];
  tools: (ToolRequisitionQty & { rate: number | null })[];
};

const TOOL_COST_SELECT = {
  quantityRequested: true,
  issued: true,
  quantityIssued: true,
  returned: true,
  quantityReturned: true,
  rate: true,
} as const;

type GroupForExpense = GroupCostInputs & {
  orgNodeId: string;
  siteLocation: string;
  remarks: string[];
  sourceEntry: {
    topic: string | null;
    linkedTopic: { name: string } | null;
    discussionPoints: string[];
    orgNodeId: string | null;
    items: { text: string }[];
    manpowerRequisitions: { purpose: string | null }[];
  } | null;
  // For a group whose agenda entry was removed: the requisitions its workers
  // were dispatched on still say what the work was and where.
  requisitionHints: { purpose: string | null; site: string }[];
};

export type ExpenseRow = { siteLocation: string; description: string; lc: number; mc: number; total: number };
export type ExpenseTotals = { lc: number; mc: number; total: number };
export type ExpenseNode = {
  id: string;
  name: string;
  type: string;
  ownRows: ExpenseRow[];
  ownTotal: ExpenseTotals;
  rollupTotal: ExpenseTotals;
  children: ExpenseNode[];
};

const zero = (): ExpenseTotals => ({ lc: 0, mc: 0, total: 0 });
const add = (a: ExpenseTotals, b: ExpenseTotals): ExpenseTotals => ({ lc: a.lc + b.lc, mc: a.mc + b.mc, total: a.total + b.total });

function groupLc(g: GroupCostInputs): number {
  return g.workers
    .filter((w) => !w.onLeave)
    .reduce((sum, w) => sum + (workerPay(w) ?? 0), 0);
}

function groupMc(g: GroupCostInputs): number {
  return g.tools.reduce((sum, t) => sum + (toolCost(t) ?? 0), 0);
}

/** Fetches every Work Distribution group whose date falls in [weekStart, weekEnd]. */
async function fetchGroupsInRange(weekStart: Date, weekEnd: Date): Promise<GroupForExpense[]> {
  const dists = await prisma.workDistribution.findMany({
    where: { distributionDate: { gte: weekStart, lte: weekEnd } },
    include: {
      groups: {
        include: {
          workers: {
            select: {
              onLeave: true,
              wage: true,
              otNormalWage: true,
              otOddWage: true,
              otHours: true,
              otOddHours: true,
              halfDay: true,
              share: true,
              transferStatus: true,
              worker: { select: { name: true } },
              requisition: { select: { purpose: true, sectionEntry: { select: { topic: true, linkedTopic: { select: { name: true } } } } } },
            },
          },
          tools: { select: TOOL_COST_SELECT },
          sourceEntry: {
            select: {
              topic: true,
              discussionPoints: true,
              manpowerLines: true,
              orgNodeId: true,
              linkedTopic: { select: { name: true } },
              items: { select: { text: true }, orderBy: { order: 'asc' } },
              manpowerRequisitions: { select: { purpose: true }, orderBy: { order: 'asc' } },
            },
          },
        },
      },
    },
  });
  const groups = dists.flatMap((d) => d.groups);
  // Drivers named as labour in a group's Work Plan entry are costed there too.
  const planned = await plannedDriversByGroup(groups);
  return groups.map((g) => ({
    ...g,
    requisitionHints: g.workers
      .filter((w) => w.requisition)
      .map((w) => ({ purpose: w.requisition!.purpose, site: w.requisition!.sectionEntry.linkedTopic?.name || w.requisition!.sectionEntry.topic || '' })),
    workers: [...g.workers, ...(planned.get(g.id) ?? []).map(driverAsPayRow)],
  })) as any;
}

/** Ids of the given nodes and everything beneath them. */
export async function subtreeNodeIds(rootIds: string[]): Promise<Set<string>> {
  const tree = await getOrgTree();
  const roots = new Set(rootIds);
  const ids = new Set<string>();
  const collect = (n: { id: string; children: any[] }) => {
    ids.add(n.id);
    n.children.forEach(collect);
  };
  const walk = (n: { id: string; children: any[] }) => (roots.has(n.id) ? collect(n) : n.children.forEach(walk));
  tree.forEach(walk);
  return ids;
}

/**
 * Builds the division/section/unit expense tree for one week — company-wide,
 * or (rootIds given) only the subtrees under those nodes, for a head's own
 * dashboard. A root nested inside another root is covered by the outer one.
 */
export async function getWeeklyExpenseTree(weekStart: Date, weekEnd: Date, rootIds?: string[], opts: { keepEmpty?: boolean } = {}) {
  const [groups, tree] = await Promise.all([fetchGroupsInRange(weekStart, weekEnd), getOrgTree()]);

  // Live-derive orgNode/siteLocation/description exactly like the rest of the
  // app (see getGroupOrgNodeId / the auto-sync-from-relation pattern) — a
  // group whose Agenda 2 entry was reassigned since should report under its
  // *current* unit, not the one it was created under. siteLocation in
  // particular must prefer the linked Topic's current name over the plain
  // `topic` text — for a Project/Topic-picked entry (the normal case since
  // Phase 27), `topic` itself is always null, so skipping linkedTopic here
  // silently produced an empty site name for every such entry (the bug the
  // user reported — this pipeline was missed when the other 5 live-derive
  // call sites were updated).
  const rowsByOrgNode = new Map<string, Map<string, ExpenseRow>>();
  for (const g of groups) {
    const orgNodeId = g.sourceEntry?.orgNodeId || g.orgNodeId;
    const siteLocation =
      (g.sourceEntry ? g.sourceEntry.linkedTopic?.name || g.sourceEntry.topic || '' : g.siteLocation) ||
      g.requisitionHints.find((h) => h.site)?.site ||
      '';
    // Work items, then any requisition "For" text they don't already cover —
    // same as the Daily Work Report.
    const workItems = g.sourceEntry
      ? [...g.sourceEntry.discussionPoints, ...g.sourceEntry.items.map((i) => i.text)].map((t) => t.trim()).filter(Boolean)
      : g.remarks;
    const purposes = g.sourceEntry ? g.sourceEntry.manpowerRequisitions.map((r) => r.purpose) : g.requisitionHints.map((h) => h.purpose);
    const description = [...new Set(workDescriptionWithPurposes(workItems, purposes))].join('; ');
    const lc = groupLc(g);
    const mc = groupMc(g);
    if (lc === 0 && mc === 0) continue;

    if (!rowsByOrgNode.has(orgNodeId)) rowsByOrgNode.set(orgNodeId, new Map());
    const rows = rowsByOrgNode.get(orgNodeId)!;
    const key = `${siteLocation}::${description}`;
    const existing = rows.get(key);
    if (existing) {
      existing.lc += lc;
      existing.mc += mc;
      existing.total += lc + mc;
    } else {
      rows.set(key, { siteLocation, description, lc, mc, total: lc + mc });
    }
  }

  function buildNode(n: { id: string; name: string; type: string; children: any[] }): ExpenseNode {
    const ownRows = [...(rowsByOrgNode.get(n.id)?.values() ?? [])].sort((a, b) => b.total - a.total);
    const ownTotal = ownRows.reduce((sum, r) => add(sum, { lc: r.lc, mc: r.mc, total: r.total }), zero());
    const children = n.children.map(buildNode);
    const rollupTotal = children.reduce((sum, c) => add(sum, c.rollupTotal), ownTotal);
    return { id: n.id, name: n.name, type: n.type, ownRows, ownTotal, rollupTotal, children };
  }

  const fullTree = tree.map(buildNode);

  let scopedTree = fullTree;
  if (rootIds) {
    const roots = new Set(rootIds);
    const pick = (n: ExpenseNode): ExpenseNode[] => (roots.has(n.id) ? [n] : n.children.flatMap(pick));
    scopedTree = fullTree.flatMap(pick);
  }
  const scopedIds = new Set<string>();
  const collectIds = (n: ExpenseNode) => {
    scopedIds.add(n.id);
    n.children.forEach(collectIds);
  };
  scopedTree.forEach(collectIds);

  // Prune branches with nothing to show this week, so the statement isn't
  // cluttered with dozens of zero-expense units.
  function prune(node: ExpenseNode): ExpenseNode | null {
    const children = node.children.map(prune).filter((c): c is ExpenseNode => c !== null);
    if (node.rollupTotal.total === 0 && children.length === 0) return null;
    return { ...node, children };
  }
  const prunedTree = opts.keepEmpty ? scopedTree : scopedTree.map(prune).filter((n): n is ExpenseNode => n !== null);

  const companyTotals = prunedTree.reduce((sum, n) => add(sum, n.rollupTotal), zero());

  const allRows = [...rowsByOrgNode.entries()]
    .filter(([orgNodeId]) => scopedIds.has(orgNodeId))
    .flatMap(([orgNodeId, rows]) => [...rows.values()].map((r) => ({ ...r, orgNodeId })));
  const topSites = [...allRows].sort((a, b) => b.total - a.total).slice(0, 8);

  return { tree: prunedTree, companyTotals, topSites };
}

/**
 * (lc,mc,total) per week, for the trend chart — `numWeeks` weeks ending at
 * `lastWeekStart`. Company-wide, or only groups belonging to `scopeIds`.
 */
export async function getExpenseTrend(lastWeekStart: Date, numWeeks: number, scopeIds?: Set<string>) {
  const firstWeekStart = addDays(lastWeekStart, -7 * (numWeeks - 1));
  const rangeEnd = addDays(lastWeekStart, 7);
  const groups = (await fetchGroupsInRangeWithDate(firstWeekStart, rangeEnd)).filter(
    (g) => !scopeIds || scopeIds.has(g.sourceEntry?.orgNodeId || g.orgNodeId)
  );

  const weeks: { weekStart: string; lc: number; mc: number; total: number }[] = [];
  for (let i = 0; i < numWeeks; i++) {
    const ws = addDays(firstWeekStart, i * 7);
    const we = addDays(ws, 6);
    let lc = 0;
    let mc = 0;
    for (const g of groups) {
      if (g.distributionDate < ws || g.distributionDate > we) continue;
      lc += groupLc(g);
      mc += groupMc(g);
    }
    weeks.push({ weekStart: ws.toISOString().slice(0, 10), lc, mc, total: lc + mc });
  }
  return weeks;
}

async function fetchGroupsInRangeWithDate(weekStart: Date, weekEnd: Date) {
  const dists = await prisma.workDistribution.findMany({
    where: { distributionDate: { gte: weekStart, lte: weekEnd } },
    include: {
      groups: {
        include: {
          workers: {
            select: {
              onLeave: true,
              wage: true,
              otNormalWage: true,
              otOddWage: true,
              otHours: true,
              otOddHours: true,
              halfDay: true,
              share: true,
              transferStatus: true,
              worker: { select: { name: true } },
            },
          },
          tools: { select: TOOL_COST_SELECT },
          sourceEntry: { select: { orgNodeId: true, manpowerLines: true } },
        },
      },
    },
  });
  const groups = dists.flatMap((d) => d.groups.map((g) => ({ ...g, distributionDate: d.distributionDate })));
  // Drivers named as labour are costed here too, so the trend matches the statement.
  const planned = await plannedDriversByGroup(groups);
  return groups.map((g) => ({ ...g, workers: [...g.workers, ...(planned.get(g.id) ?? []).map(driverAsPayRow)] })) as (GroupCostInputs & {
    distributionDate: Date;
    orgNodeId: string;
    sourceEntry: { orgNodeId: string | null } | null;
  })[];
}

/**
 * (lc,mc,total) per bucket — any list of [start, end] ranges (inclusive),
 * e.g. the 12 months of a year for the yearly dashboard. Company-wide, or
 * only groups belonging to `scopeIds`.
 */
export async function getExpenseTrendBuckets(buckets: { label: string; start: Date; end: Date }[], scopeIds?: Set<string>) {
  if (buckets.length === 0) return [];
  const groups = (await fetchGroupsInRangeWithDate(buckets[0].start, buckets[buckets.length - 1].end)).filter(
    (g) => !scopeIds || scopeIds.has(g.sourceEntry?.orgNodeId || g.orgNodeId)
  );
  return buckets.map((b) => {
    let lc = 0;
    let mc = 0;
    for (const g of groups) {
      if (g.distributionDate < b.start || g.distributionDate > b.end) continue;
      lc += groupLc(g);
      mc += groupMc(g);
    }
    return { weekStart: b.label, lc, mc, total: lc + mc };
  });
}
