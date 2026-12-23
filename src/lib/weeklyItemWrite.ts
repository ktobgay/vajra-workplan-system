// Validates the fields of a Weekly Plan item from a request body.
import { prisma } from '@/lib/prisma';
import { WEEKLY_STATUS_KEYS } from '@/lib/weeklyPlanShared';
import { isSameOrBelow, parseDay, parseNumber } from '@/lib/weeklyPlan';

export const PLAN_FIELDS = ['projectId', 'topicId', 'workName', 'code', 'description', 'quantity', 'unit', 'rate', 'sectionId', 'startDate', 'endDate', 'remarks'] as const;
export const SECTION_FIELDS = ['cellId', 'plannedWorkers', 'sectionRemarks', 'status'] as const;

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * Turns the allowed keys of `body` into Prisma data. `sectionIdForCell` is
 * the item's section after this change, which a cell must sit under.
 */
export async function buildItemData(
  body: Record<string, unknown>,
  keys: readonly string[],
  sectionIdForCell: string | null
): Promise<{ data: Record<string, any> } | { error: string }> {
  const data: Record<string, any> = {};
  for (const key of keys) {
    if (body[key] === undefined) continue;
    const v = body[key];
    switch (key) {
      case 'projectId':
      case 'topicId':
      case 'sectionId':
      case 'cellId':
        data[key] = text(v);
        break;
      case 'workName':
      case 'unit':
      case 'remarks':
      case 'sectionRemarks':
        data[key] = text(v);
        break;
      case 'code':
        data.code = text(v) ?? '';
        break;
      case 'description': {
        const d = text(v);
        if (!d) return { error: 'Description of work is needed.' };
        data.description = d;
        break;
      }
      case 'quantity':
      case 'rate': {
        const n = parseNumber(v);
        if (n === undefined || (n !== null && n < 0)) return { error: `${key === 'rate' ? 'Rate' : 'Qty'} must be a number.` };
        data[key] = n;
        break;
      }
      case 'plannedWorkers': {
        const n = parseNumber(v);
        if (n === undefined || (n !== null && (n < 0 || !Number.isInteger(n)))) return { error: 'Planned workers must be a whole number.' };
        data.plannedWorkers = n;
        break;
      }
      case 'startDate':
      case 'endDate': {
        const d = parseDay(v);
        if (d === undefined) return { error: 'Bad date.' };
        data[key] = d;
        break;
      }
      case 'status':
        if (typeof v !== 'string' || !WEEKLY_STATUS_KEYS.includes(v)) return { error: 'Bad status.' };
        data.status = v;
        break;
    }
  }
  if (data.topicId) {
    const t = await prisma.topic.findUnique({ where: { id: data.topicId }, select: { projectId: true } });
    if (!t) return { error: 'That site is gone.' };
    if (data.projectId === undefined || data.projectId === null) data.projectId = t.projectId;
    else if (data.projectId !== t.projectId) return { error: 'That site is not under the chosen project.' };
  }
  // Items go to one of the sections; a section's own units are picked as the cell.
  if (data.sectionId) {
    const n = await prisma.orgNode.findUnique({ where: { id: data.sectionId }, select: { type: true } });
    if (!n) return { error: 'That section is gone.' };
    if (n.type !== 'SECTION') return { error: 'Pick one of the sections.' };
  }
  if (data.status !== undefined) data.statusSetAt = new Date();
  if (data.cellId && sectionIdForCell && (data.cellId === sectionIdForCell || !(await isSameOrBelow(data.cellId, sectionIdForCell)))) {
    return { error: 'The cell must be a unit under the item’s section.' };
  }
  return { data };
}
