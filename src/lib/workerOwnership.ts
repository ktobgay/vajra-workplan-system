import { prisma } from '@/lib/prisma';
import { getNodesUserCanFill } from '@/lib/org';

/**
 * Which unit/section/division a worker belongs to. Workers carry no unit of
 * their own: it comes from their designation's Manpower Type scope (Master
 * Data). Returns designation label → owning node ids. An empty list means the
 * type is shared company-wide (no single owner).
 */
export async function ownerNodesByDesignation(): Promise<Map<string, string[]>> {
  const types = await prisma.manpowerType.findMany({
    where: { active: true },
    select: { label: true, orgNodes: { select: { id: true } } },
  });
  const map = new Map<string, string[]>();
  for (const t of types) {
    const ids = map.get(t.label) ?? [];
    for (const n of t.orgNodes) if (!ids.includes(n.id)) ids.push(n.id);
    map.set(t.label, ids);
  }
  return map;
}

/** Node ids this user is responsible for (Admin/Director: every node). */
export async function myNodeIds(userId: string, role: string): Promise<Set<string>> {
  return new Set((await getNodesUserCanFill(userId, role)).map((n) => n.id));
}

/** True when the worker's unit is one the user is head of (or the worker is shared). */
export function ownsWorker(ownerIds: string[], mine: Set<string>): boolean {
  return ownerIds.length === 0 || ownerIds.some((id) => mine.has(id));
}

/** Parses YYYY-MM-DD to that day's UTC midnight (how dates are stored). */
export function dayFromISO(s: unknown): Date | null {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + 'T00:00:00.000Z');
  return Number.isNaN(d.getTime()) ? null : d;
}
