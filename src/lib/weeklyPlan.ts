// Weekly Plan — server-side rules (who may do what, auto codes).
import { currentSite, prisma } from '@/lib/prisma';
import { can } from '@/lib/access';
import { canOpenWorkPlanNormally, getAncestorIds, getHeadedNodesOnly } from '@/lib/org';
import { codePrefix } from '@/lib/weeklyPlanShared';

type SessionUser = { id: string; systemRole: string };

/** The Project Coordinator side: make plans, edit every item, send to sections. */
export async function canManageWeeklyPlans(user: SessionUser): Promise<boolean> {
  return can(user, 'weeklyPlanManage', () => canOpenWorkPlanNormally(user));
}

/** Which kinds of node make their own weekly plan: sections, and on VCSC-2 units too. */
export function hasOwnWeeklyPlan(type: string): boolean {
  return type === 'SECTION' || (type === 'UNIT' && currentSite() === 'vcsc2');
}

/** Sections (and on VCSC-2 units) this user heads: the ones they can make their own weekly plans for. */
export async function plannedNodeIds(userId: string): Promise<string[]> {
  const rows = await prisma.orgNode.findMany({ where: { heads: { some: { userId } } }, select: { id: true, type: true } });
  return rows.filter((r) => hasOwnWeeklyPlan(r.type)).map((r) => r.id);
}

/** Is this plan a unit's own (VCSC-2)? */
export async function isUnitPlan(ownerNodeId: string | null): Promise<boolean> {
  if (!ownerNodeId) return false;
  const owner = await prisma.orgNode.findUnique({ where: { id: ownerNodeId }, select: { type: true } });
  return owner?.type === 'UNIT';
}

/**
 * Where an item of a unit's plan goes: the unit itself unless its head picked
 * another unit it shares work with, or a section (whose head then picks the
 * unit). Work for a unit is filed under that unit's section so that section's
 * head and the PC see it; a unit straight under a division has no section.
 */
export async function unitPlanPlace(ownerNodeId: string, picked: { sectionId?: unknown; cellId?: unknown }): Promise<{ sectionId: string | null; cellId: string | null } | { error: string }> {
  if (!picked.cellId && typeof picked.sectionId === 'string' && picked.sectionId) return { sectionId: picked.sectionId, cellId: null };
  const cellId = typeof picked.cellId === 'string' && picked.cellId ? picked.cellId : ownerNodeId;
  const unit = await prisma.orgNode.findUnique({ where: { id: cellId }, select: { type: true } });
  if (unit?.type !== 'UNIT') return { error: 'Pick a unit or a section.' };
  const above = await prisma.orgNode.findFirst({ where: { id: { in: await getAncestorIds(cellId) }, type: 'SECTION' }, select: { id: true } });
  return { sectionId: above?.id ?? null, cellId };
}

/** May this user change the whole plan (items, send, delete)? The PC side for PC plans; the section's or unit's head for its own plan. */
export async function canEditPlan(user: SessionUser, plan: { ownerNodeId: string | null }): Promise<boolean> {
  if (plan.ownerNodeId) return (await plannedNodeIds(user.id)).includes(plan.ownerNodeId);
  return canManageWeeklyPlans(user);
}

/** Node ids whose weekly items this user answers for as a section/unit head (Admin/Director too, if they head any). */
export async function weeklyHeadNodeIds(userId: string): Promise<string[]> {
  return (await getHeadedNodesOnly(userId)).map((n) => n.id);
}

/** Is `nodeId` the same as, or somewhere below, `ancestorId`? */
export async function isSameOrBelow(nodeId: string, ancestorId: string): Promise<boolean> {
  let cursor: string | null = nodeId;
  for (let guard = 0; cursor && guard < 50; guard++) {
    if (cursor === ancestorId) return true;
    const n: { parentId: string | null } | null = await prisma.orgNode.findUnique({ where: { id: cursor }, select: { parentId: true } });
    cursor = n?.parentId ?? null;
  }
  return false;
}

/** Next free code for a project/site, e.g. "OFF-004". Codes are kept unique in code, not by the database. */
export async function nextWeeklyCode(name: string): Promise<string> {
  const prefix = codePrefix(name);
  const rows = await prisma.weeklyPlanItem.findMany({ where: { code: { startsWith: `${prefix}-` } }, select: { code: true } });
  let max = 0;
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  for (const r of rows) {
    const m = re.exec(r.code);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

/** The name a code is made from: the site (topic) if picked, else the project. */
export async function codeSourceName(projectId: string | null, topicId: string | null): Promise<string | null> {
  if (topicId) {
    const t = await prisma.topic.findUnique({ where: { id: topicId }, select: { name: true } });
    if (t) return t.name;
  }
  if (projectId) {
    const p = await prisma.project.findUnique({ where: { id: projectId }, select: { name: true } });
    if (p) return p.name;
  }
  return null;
}

/** 'YYYY-MM-DD' -> Date at UTC midnight; '' / null -> null; anything else -> undefined (invalid). */
export function parseDay(v: unknown): Date | null | undefined {
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const d = new Date(`${v}T00:00:00.000Z`);
  return isNaN(d.getTime()) ? undefined : d;
}

/** Item dates must fall inside the plan's week. */
export function outsidePlan(d: Date | null | undefined, plan: { weekStart: Date; weekEnd: Date }): boolean {
  return !!d && (d < plan.weekStart || d > plan.weekEnd);
}
export const OUTSIDE_PLAN_ERROR = 'Start and end dates must be within the week of the plan.';

export function parseNumber(v: unknown): number | null | undefined {
  if (v === null || v === '' || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export const weeklyItemInclude = {
  project: { select: { id: true, name: true } },
  topic: { select: { id: true, name: true } },
  section: { select: { id: true, name: true, type: true } },
  cell: { select: { id: true, name: true } },
  _count: { select: { dailyItems: true } },
} as const;
