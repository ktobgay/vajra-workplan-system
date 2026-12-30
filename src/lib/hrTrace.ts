import { prisma } from './prisma';
import { can, isAdminOrDirectorRole } from './access';
import { getNodesUserCanFill } from './org';
import { loadReportDistribution } from './reportDistribution';
import { hrAreas, payParts, type HrTrace, type HrUnit } from './hrExpenditure';

/**
 * Who makes up each HR Expenditure row: area -> unit and its head -> workers
 * with how each amount is worked out. Totals are the report's own. Names and
 * wages follow Work Distribution: Admin/Director see everyone, a head sees
 * their own units and the workers they sent to others; the rest is a count.
 */
export async function hrTrace(id: string, user: { id: string; role: string }): Promise<HrTrace | null> {
  const dist = await loadReportDistribution(id);
  if (!dist) return null;
  const seeAll = await can(user, 'workDistributionManage', isAdminOrDirectorRole(user.role));
  const mine = new Set(seeAll ? [] : (await getNodesUserCanFill(user.id, user.role)).map((n) => n.id));

  const nodes = new Map(
    (await prisma.orgNode.findMany({ select: { id: true, parentId: true, heads: { orderBy: { id: 'asc' }, select: { user: { select: { name: true } } } } } })).map((n) => [n.id, n])
  );
  // A unit without a head is run by the nearest one above it that has one.
  const headsOf = (nodeId: string) => {
    for (let n = nodes.get(nodeId); n; n = n.parentId ? nodes.get(n.parentId) : undefined) if (n.heads.length) return n.heads.map((h) => h.user.name);
    return [];
  };

  const siteOf = new Map(dist.groups.map((g) => [g.id, g.siteLocation || 'another area']));
  const { areas, missingWage } = hrAreas(dist.groups as any[]);
  const namesSeen = new Set<string>();
  const out = areas.map((a) => {
    const units = new Map<string, HrUnit>();
    for (const g of a.groups as any[]) {
      const node = g.sourceEntry?.orgNode ?? g.orgNode;
      const u: HrUnit = units.get(node.id) ?? { id: node.id, unit: node.name, heads: headsOf(node.id), count: 0, amount: 0, workers: [], hidden: 0 };
      for (const w of g.workers) {
        const parts = payParts(w);
        u.count++;
        u.amount += parts.amount;
        if (!seeAll && !mine.has(node.id) && !(w.requisition && mine.has(w.requisition.targetOrgNodeId))) {
          u.hidden++;
          continue;
        }
        namesSeen.add(w.worker.name);
        u.workers.push({
          name: w.worker.name,
          designation: w.worker.designation ?? '',
          // Not chosen, but the entry has a single work description: it is that one.
          work: w.entryItem?.text ?? w.workRequisition?.purpose ?? (g.remarks.length === 1 ? g.remarks[0] : ''),
          note: [
            w.requisition && w.requisition.targetOrgNodeId !== node.id ? `Sent by ${w.requisition.targetOrgNode.name}` : '',
            w.transferFromGroupId ? `Moved from ${siteOf.get(w.transferFromGroupId) ?? 'another area'}` : '',
          ].filter(Boolean).join('; '),
          ...parts,
        });
      }
      units.set(node.id, u);
    }
    return { site: a.site, count: a.workers, amount: a.amount, units: [...units.values()].filter((u) => u.count > 0) };
  });
  return {
    date: dist.distributionDate.toISOString(),
    projectName: dist.projectName,
    areas: out,
    total: out.reduce((n, a) => n + a.amount, 0),
    count: out.reduce((n, a) => n + a.count, 0),
    missingWage: missingWage.filter((n) => namesSeen.has(n)),
  };
}
