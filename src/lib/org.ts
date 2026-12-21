import { prisma } from '@/lib/prisma';
import { OrgNode, OrgNodeType, User } from '@prisma/client';
import { DRIVER_OWNER_UNIT_NAME } from '@/lib/driverVehicle';
import { can } from '@/lib/access';

// Never include the full User record (has passwordHash) in anything returned
// to the client — this is the safe subset for "who are the heads" display.
export type SafeUser = Pick<User, 'id' | 'name' | 'designation' | 'systemRole'>;
const SAFE_USER_SELECT = { id: true, name: true, designation: true, systemRole: true } as const;

export type OrgNodeWithRelations = OrgNode & {
  heads: SafeUser[];
  children: OrgNodeWithRelations[];
};

/** Full org tree, each node with its heads (0+) and children, ordered. */
export async function getOrgTree(): Promise<OrgNodeWithRelations[]> {
  const all = await prisma.orgNode.findMany({
    include: { heads: { include: { user: { select: SAFE_USER_SELECT } } } },
    orderBy: { order: 'asc' },
  });

  const byId = new Map<string, OrgNodeWithRelations>();
  all.forEach((n) => byId.set(n.id, { ...n, heads: n.heads.map((h) => h.user), children: [] }));

  const roots: OrgNodeWithRelations[] = [];
  all.forEach((n) => {
    const node = byId.get(n.id)!;
    if (n.parentId) {
      byId.get(n.parentId)?.children.push(node);
    } else {
      roots.push(node);
    }
  });
  return roots;
}

/** All descendant node ids of a given node (for "am I responsible for this leaf" checks). */
async function getDescendantIds(nodeId: string): Promise<string[]> {
  const children = await prisma.orgNode.findMany({ where: { parentId: nodeId } });
  let ids = children.map((c) => c.id);
  for (const c of children) {
    ids = ids.concat(await getDescendantIds(c.id));
  }
  return ids;
}

/**
 * All ancestor node ids of a given node, walking up via parentId (for "does a
 * Section/Division-level scoping also cover this unit" checks — mirrors the
 * ancestor-inclusive spirit of isHeadOfNode's resolution, but for manpower
 * type scoping rather than head permissions).
 */
export async function getAncestorIds(nodeId: string): Promise<string[]> {
  const ids: string[] = [];
  let current = await prisma.orgNode.findUnique({ where: { id: nodeId } });
  while (current?.parentId) {
    ids.push(current.parentId);
    current = await prisma.orgNode.findUnique({ where: { id: current.parentId } });
  }
  return ids;
}

/**
 * The actual "is this user a head of this node, or of an ancestor with no
 * closer head covering it" resolution — no ADMIN/DIRECTOR bypass here.
 * Factored out of canUserFillNode so a narrower check (see
 * canActOnRequisitionForNode below) can reuse the exact same resolution
 * logic without also inheriting canUserFillNode's blanket Admin bypass.
 */
async function isHeadOfNode(userId: string, orgNodeId: string): Promise<boolean> {
  const node = await prisma.orgNode.findUnique({ where: { id: orgNodeId }, include: { heads: true } });
  if (!node) return false;

  if (node.heads.some((h) => h.userId === userId)) return true;

  // Walk up: if some ancestor has this user as a head, and there is no
  // closer head between that ancestor and this node, this user is responsible.
  let current = node;
  while (current.parentId) {
    const parent = await prisma.orgNode.findUnique({ where: { id: current.parentId }, include: { heads: true } });
    if (!parent) break;
    if (parent.heads.some((h) => h.userId === userId)) return true;
    if (parent.heads.length > 0) return false; // closer head(s) exist and this user isn't one of them
    current = parent;
  }
  return false;
}

/**
 * The user responsible for a unit: its first head, or — when it has none —
 * the first head of the nearest ancestor that has one. Null if nobody heads it.
 */
export async function resolveNodeHeadUserId(orgNodeId: string): Promise<string | null> {
  let current = await prisma.orgNode.findUnique({ where: { id: orgNodeId }, include: { heads: { orderBy: { id: 'asc' } } } });
  while (current) {
    if (current.heads.length > 0) return current.heads[0].userId;
    if (!current.parentId) return null;
    current = await prisma.orgNode.findUnique({ where: { id: current.parentId }, include: { heads: { orderBy: { id: 'asc' } } } });
  }
  return null;
}

/**
 * Can this user fill the Daily Work Distribution entry for orgNodeId?
 * True if: they are ADMIN/DIRECTOR, OR they are one of the heads of that
 * exact node, OR they are one of the heads of an ancestor node that has no
 * more specific head beneath it covering this node (the "section head
 * covers unheaded units" rule).
 */
export async function canUserFillNode(user: Pick<User, 'id'> & { systemRole: string }, orgNodeId: string): Promise<boolean> {
  if (user.systemRole === 'ADMIN' || user.systemRole === 'DIRECTOR') return true;
  return isHeadOfNode(user.id, orgNodeId);
}

/**
 * Who may fulfill or cancel a Manpower Requisition for orgNodeId — narrower
 * than canUserFillNode on purpose: Admin does **not** get a blanket bypass
 * here (confirmed decision — Admin may only act on a requisition for a unit
 * they actually head, exactly like any other head; ADMIN's usual
 * company-wide bypass is deliberately withheld for this one feature).
 * DIRECTOR keeps full company-wide access, unchanged.
 */
export async function canActOnRequisitionForNode(user: Pick<User, 'id'> & { systemRole: string }, orgNodeId: string): Promise<boolean> {
  if (user.systemRole === 'DIRECTOR') return true;
  return isHeadOfNode(user.id, orgNodeId);
}

/**
 * Is this user responsible for the "Store & Procurement Section" node — the
 * team that owns Tools & Equipment checkouts company-wide? Reuses the same
 * head-resolution/fallback-to-parent rule as canUserFillNode, just anchored
 * to this one specific, real section rather than a Work Plan's orgNodeId.
 */
export async function isStoreProcurementHead(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  if (user.systemRole === 'ADMIN' || user.systemRole === 'DIRECTOR') return true;
  const node = await prisma.orgNode.findFirst({ where: { name: 'Store & Procurement Section' } });
  if (!node) return false;
  return canUserFillNode(user, node.id);
}

/**
 * Who may manage Master Data's "Store & Procurement" tab (the 5 real store
 * units' own Tools & Equipment lists) — deliberately narrower than
 * isStoreProcurementHead above: confirmed decision, **no ADMIN/DIRECTOR
 * bypass at all** here. Only the real Store & Procurement Section head (or a
 * covering ancestor head) may add/edit/delete items; Admin and Director both
 * see the tab as read-only, same as everyone else, and are explicitly not
 * given a special exception the way they are for every other Master Data
 * list.
 */
export async function canManageStoreProcurementMasterDataNormally(user: Pick<User, 'id'>): Promise<boolean> {
  const node = await prisma.orgNode.findFirst({ where: { name: 'Store & Procurement Section' } });
  if (!node) return false;
  return isHeadOfNode(user.id, node.id);
}

/**
 * Who may access the Tool Checkouts page/menu — confirmed decision: Admin
 * explicitly excluded, Director keeps full access. Different from both
 * isStoreProcurementHead (still used by the shared Work Distribution
 * tool-return route, where Admin's blanket access is unchanged — that
 * route's own separate "using unit's head" bypass makes Admin's access there
 * a broader, different question this change deliberately leaves alone) and
 * canManageStoreProcurementMasterData (which excludes Director too, for
 * Master Data specifically).
 */
export async function isStoreProcurementHeadStrictNormally(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  if (user.systemRole === 'DIRECTOR') return true;
  const node = await prisma.orgNode.findFirst({ where: { name: 'Store & Procurement Section' } });
  if (!node) return false;
  return isHeadOfNode(user.id, node.id);
}

/**
 * Who may access the Vehicle Engagement page/menu (both its Engagement and
 * Maintenance tabs) — confirmed decision: Admin explicitly excluded,
 * Director keeps full access. Different from isMechanicalHead below, which
 * still governs Daily Work Report Section F's own "who can view the
 * pointer card" check on the Work Report page, unaffected by this change.
 */
export async function isMechanicalHeadStrictNormally(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  if (user.systemRole === 'DIRECTOR') return true;
  const node = await prisma.orgNode.findFirst({ where: { name: 'Mechanical' } });
  if (!node) return false;
  return isHeadOfNode(user.id, node.id);
}

/** The real Mechanical unit head (or a covering ancestor head) — no Admin/Director bypass. */
export async function isRealMechanicalHead(user: Pick<User, 'id'>): Promise<boolean> {
  const node = await prisma.orgNode.findFirst({ where: { name: 'Mechanical' } });
  if (!node) return false;
  return isHeadOfNode(user.id, node.id);
}

/** Who may add/edit/delete Master Data's Drivers & Vehicles: Admin, Director, or the Mechanical unit head. */
export async function canManageDriverVehicleMasterDataNormally(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  if (user.systemRole === 'ADMIN' || user.systemRole === 'DIRECTOR') return true;
  return isRealMechanicalHead(user);
}

/**
 * Is this user responsible for the "Construction & Safety Supervision" unit
 * — the only unit (besides Admin/Director) allowed to write Section C
 * (General & Administrative Costs) on the Daily Work Report. Same
 * head-resolution/fallback-to-parent rule and same name-lookup fragility as
 * isStoreProcurementHead above.
 */
export async function isConstructionSafetySupervisionHead(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  if (user.systemRole === 'ADMIN' || user.systemRole === 'DIRECTOR') return true;
  const node = await prisma.orgNode.findFirst({ where: { name: 'Construction & Safety Supervision' } });
  if (!node) return false;
  return canUserFillNode(user, node.id);
}

/**
 * Is this user responsible for the "Mechanical" unit — the only unit
 * (besides Admin/Director) allowed to write Section F (Capital Expenditure -
 * Vehicle/Machinery Engaged) on the Daily Work Report. Same
 * head-resolution/fallback-to-parent rule and same name-lookup fragility as
 * isStoreProcurementHead above.
 */
export async function isMechanicalHead(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  if (user.systemRole === 'ADMIN' || user.systemRole === 'DIRECTOR') return true;
  const node = await prisma.orgNode.findFirst({ where: { name: 'Mechanical' } });
  if (!node) return false;
  return canUserFillNode(user, node.id);
}

/**
 * Who can manage the shared Project/Topic lists (see Project/Topic models) —
 * a deliberately narrow grant: Admin only (Director is explicitly excluded,
 * confirmed by the user — same asymmetry as Section D's "Admin only" rule on
 * the Daily Work Report), plus whoever heads one of these 3 named top-level
 * divisions. Same name-lookup fragility as the other helpers in this file —
 * if any of these 3 real divisions is ever renamed, this silently stops
 * granting access to anyone but Admin.
 */
const PROJECT_TOPIC_MANAGER_DIVISIONS = [
  'Project Coordinator (Documentation & Reporting)',
  'Project Engineer (Project Execution)',
  'HR & Admin Head (Support & Administrative)',
];

export async function canManageProjectsAndTopicsNormally(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  if (user.systemRole === 'ADMIN') return true; // Director deliberately excluded — Admin only, per explicit decision
  const nodes = await prisma.orgNode.findMany({ where: { name: { in: PROJECT_TOPIC_MANAGER_DIVISIONS } } });
  for (const node of nodes) {
    if (await canUserFillNode(user, node.id)) return true;
  }
  return false;
}

/** The unit that owns the Driver & Vehicle list (see src/lib/driverVehicle.ts). */
export async function getDriverOwnerNode(): Promise<{ id: string; name: string } | null> {
  return prisma.orgNode.findFirst({ where: { name: DRIVER_OWNER_UNIT_NAME }, select: { id: true, name: true } });
}

/**
 * Who may open (create or duplicate) a daily Work Plan — Admin/Director, plus
 * whoever heads one of these 2 named divisions. Same name-lookup fragility as
 * the other helpers in this file: renaming either division silently revokes
 * its head's access.
 */
const WORK_PLAN_OPENER_DIVISIONS = ['Project Engineer (Project Execution)', 'Project Coordinator (Documentation & Reporting)'];

export async function canOpenWorkPlanNormally(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  if (user.systemRole === 'ADMIN' || user.systemRole === 'DIRECTOR') return true;
  const nodes = await prisma.orgNode.findMany({ where: { name: { in: WORK_PLAN_OPENER_DIVISIONS } } });
  for (const node of nodes) {
    if (await isHeadOfNode(user.id, node.id)) return true;
  }
  return false;
}

/**
 * A Work Distribution group's write-access is governed by whichever org node
 * currently "owns" it: its paired Agenda 2 entry's *current* orgNodeId if
 * that entry has since been reassigned to a different unit, else the
 * group's own stored orgNodeId. Mirrors the same live-read pattern already
 * used for siteLocation/remarks, so reassigning an entry's unit in the Work
 * Plan also moves who is allowed to edit its paired group — not just the
 * displayed label. Returns null if the group doesn't exist.
 */
export async function getGroupOrgNodeId(groupId: string): Promise<string | null> {
  const group = await prisma.workDistributionGroup.findUnique({
    where: { id: groupId },
    select: { orgNodeId: true, sourceEntry: { select: { orgNodeId: true } } },
  });
  if (!group) return null;
  return group.sourceEntry?.orgNodeId || group.orgNodeId;
}

/**
 * The actual "which nodes does this user head, plus unheaded descendants
 * that fall back to them" computation — no ADMIN/DIRECTOR bypass. Factored
 * out of getNodesUserCanFill so getRequisitionActionableNodeIds (below) can
 * reuse it for Admin too, without inheriting the "every node" bypass.
 */
export async function getHeadedNodesOnly(userId: string): Promise<OrgNode[]> {
  const headedNodes = await prisma.orgNode.findMany({ where: { heads: { some: { userId } } } });
  const result: OrgNode[] = [...headedNodes];

  for (const hn of headedNodes) {
    const descendantIds = await getDescendantIds(hn.id);
    if (descendantIds.length === 0) continue;
    const descendants = await prisma.orgNode.findMany({ where: { id: { in: descendantIds } }, include: { heads: true } });
    for (const d of descendants) {
      // Only falls back to this head if nothing closer covers it.
      if (d.heads.length === 0) {
        // verify no intermediate node between hn and d has its own head(s)
        let hasCloserHead = false;
        let cursorParentId: string | null = d.parentId;
        while (cursorParentId && cursorParentId !== hn.id) {
          const p: { parentId: string | null; heads: { userId: string }[] } | null = await prisma.orgNode.findUnique({
            where: { id: cursorParentId },
            select: { parentId: true, heads: { select: { userId: true } } },
          });
          if (!p) break;
          if (p.heads.length > 0) {
            hasCloserHead = true;
            break;
          }
          cursorParentId = p.parentId;
        }
        if (!hasCloserHead) result.push(d);
      }
    }
  }
  return result;
}

/** Flat list of nodes this user is currently responsible for (their own node(s) + any unheaded descendants that fall back to them). */
export async function getNodesUserCanFill(userId: string, systemRole: string): Promise<OrgNode[]> {
  if (systemRole === 'ADMIN' || systemRole === 'DIRECTOR') {
    return prisma.orgNode.findMany({ orderBy: { order: 'asc' } });
  }
  return getHeadedNodesOnly(userId);
}

/**
 * Which node ids this user may fulfill/cancel a Manpower Requisition for —
 * the id-only counterpart of canActOnRequisitionForNode, for the client's
 * "which of these rows can I actually act on" check without a round-trip
 * per row. DIRECTOR gets every node id (company-wide, unchanged); ADMIN
 * deliberately does **not** — only the nodes they actually head, same as
 * any other head.
 */
export async function getRequisitionActionableNodeIds(userId: string, systemRole: string): Promise<string[]> {
  if (systemRole === 'DIRECTOR') {
    const all = await prisma.orgNode.findMany({ select: { id: true } });
    return all.map((n) => n.id);
  }
  const nodes = await getHeadedNodesOnly(userId);
  return nodes.map((n) => n.id);
}

export async function canManageStoreProcurementMasterData(user: Pick<User, 'id'>): Promise<boolean> {
  return can(user, 'masterTools', () => canManageStoreProcurementMasterDataNormally(user));
}

export async function isStoreProcurementHeadStrict(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  return can(user, 'store', () => isStoreProcurementHeadStrictNormally(user));
}

export async function isMechanicalHeadStrict(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  return can(user, 'vehicleEngagement', () => isMechanicalHeadStrictNormally(user));
}

export async function canManageDriverVehicleMasterData(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  return can(user, 'masterDrivers', () => canManageDriverVehicleMasterDataNormally(user));
}

export async function canManageProjectsAndTopics(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  return can(user, 'masterProjects', () => canManageProjectsAndTopicsNormally(user));
}

export async function canOpenWorkPlan(user: Pick<User, 'id'> & { systemRole: string }): Promise<boolean> {
  return can(user, 'workPlan', () => canOpenWorkPlanNormally(user));
}
