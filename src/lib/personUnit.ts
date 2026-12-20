import { prisma } from '@/lib/prisma';
import { DRIVER_OWNER_UNIT_NAME } from '@/lib/driverVehicle';
import { ownerNodesByDesignation } from '@/lib/workerOwnership';

/** Enough about a person to tell which unit(s) they belong to. */
export type UnitSubject =
  | { kind: 'USER'; id: string }
  | { kind: 'WORKER'; designation: string; orgNodeId: string | null }
  | { kind: 'DRIVER'; orgNodeId: string | null };

/**
 * Loads the org chart once and answers, for anyone: which unit(s) are they in,
 * and which head is in charge of them?
 *  - workers: from their trade's units in Master Data → Manpower Types
 *  - drivers: the Mechanical unit, which owns the driver list
 *  - users: the unit(s) they head. Nothing records a unit for other staff.
 */
export async function loadUnits() {
  const [nodes, byTrade] = await Promise.all([
    prisma.orgNode.findMany({
      orderBy: { order: 'asc' },
      select: {
        id: true,
        name: true,
        parentId: true,
        heads: { where: { user: { active: true } }, orderBy: { id: 'asc' }, select: { userId: true } },
      },
    }),
    ownerNodesByDesignation(),
  ]);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const driverUnit = nodes.find((n) => n.name === DRIVER_OWNER_UNIT_NAME);

  function unitIds(s: UnitSubject): string[] {
    if (s.kind === 'USER') return nodes.filter((n) => n.heads.some((h) => h.userId === s.id)).map((n) => n.id);
    const own = s.orgNodeId && byId.has(s.orgNodeId) ? [s.orgNodeId] : [];
    if (s.kind === 'DRIVER') return driverUnit ? [driverUnit.id] : own;
    const trade = byTrade.get(s.designation) ?? [];
    return trade.length > 0 ? trade : own;
  }

  /** The unit's first head, or the nearest one above it. Nobody is their own supervisor. */
  function headAbove(nodeId: string, exceptUserId: string | null): string | null {
    for (let n = byId.get(nodeId); n; n = n.parentId ? byId.get(n.parentId) : undefined) {
      if (n.heads.length > 0 && !n.heads.some((h) => h.userId === exceptUserId)) return n.heads[0].userId;
    }
    return null;
  }

  /** The unit itself and everything above it. */
  function withAncestors(ids: string[]): string[] {
    const all = new Set<string>();
    for (const id of ids) for (let n = byId.get(id); n && !all.has(n.id); n = n.parentId ? byId.get(n.parentId) : undefined) all.add(n.id);
    return [...all];
  }

  /** Every unit in org-chart order, with how deep it sits. */
  function tree(): { id: string; name: string; depth: number }[] {
    const out: { id: string; name: string; depth: number }[] = [];
    const walk = (parentId: string | null, depth: number) => {
      for (const n of nodes) {
        if (n.parentId !== parentId) continue;
        out.push({ id: n.id, name: n.name, depth });
        walk(n.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }

  return {
    tree,
    withAncestors,
    unitIds,
    unitNames: (s: UnitSubject) => unitIds(s).map((id) => byId.get(id)!.name).join(', '),
    /** Usually one person. More when a trade is shared by units with different heads; none when nobody heads them. */
    headsFor: (s: UnitSubject) => {
      const self = s.kind === 'USER' ? s.id : null;
      return [...new Set(unitIds(s).map((id) => headAbove(id, self)).filter((id): id is string => !!id))];
    },
  };
}
