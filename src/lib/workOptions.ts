// The work a roster worker can be put on: the group's Agenda 2 work items,
// plus each Manpower Requisition whose "For" isn't already one of them.
// Pure — safe for client code. A choice is keyed 'item:<id>' or 'req:<id>'.
import { purposeNamesWorkItem } from './requisitionPurpose';

export type WorkItemLike = { id: string; text: string; manpowerLines: string[] };
export type RequisitionLike = {
  id: string;
  purpose: string | null;
  manpowerLabel: string;
  quantity: number;
  driverVehicleId?: string | null;
  targetOrgNode?: { name: string } | null;
};
export type WorkOption = { key: string; label: string; manpowerLines: string[]; fromRequisition: boolean };

export function requisitionLabel(r: RequisitionLike) {
  const purpose = (r.purpose ?? '').trim();
  if (purpose) return purpose;
  return `${r.manpowerLabel} (${r.quantity})${r.targetOrgNode ? ` from ${r.targetOrgNode.name}` : ''}`;
}

/**
 * The work choices for a group, and which choice each requisition counts as
 * (its own, or the work item its "For" names). Driver & Vehicle requests are
 * not work.
 */
export function groupWorkOptions(items: WorkItemLike[], requisitions: RequisitionLike[]) {
  const options: WorkOption[] = items.map((it) => ({ key: `item:${it.id}`, label: it.text, manpowerLines: it.manpowerLines, fromRequisition: false }));
  const reqToKey = new Map<string, string>();
  for (const r of requisitions) {
    if (r.driverVehicleId) continue;
    const purpose = (r.purpose ?? '').trim();
    const named = purpose ? items.find((it) => purposeNamesWorkItem(purpose, it.text) === 'exact') ?? items.find((it) => purposeNamesWorkItem(purpose, it.text)) : undefined;
    if (named) {
      reqToKey.set(r.id, `item:${named.id}`);
      continue;
    }
    const key = `req:${r.id}`;
    reqToKey.set(r.id, key);
    options.push({ key, label: requisitionLabel(r), manpowerLines: [`${r.manpowerLabel} (${r.quantity})`], fromRequisition: true });
  }
  return { options, reqToKey };
}

/**
 * The work choice a roster row is on: its work item, else the requisition
 * work it was put on, else (a worker dispatched on a requisition) that
 * requisition's work. '' = none.
 */
export function workerWorkKey(
  w: { entryItemId?: string | null; workRequisitionId?: string | null; requisitionId?: string | null },
  options: WorkOption[],
  reqToKey: Map<string, string>
): string {
  if (w.entryItemId && options.some((o) => o.key === `item:${w.entryItemId}`)) return `item:${w.entryItemId}`;
  for (const r of [w.workRequisitionId, w.requisitionId]) {
    if (r && reqToKey.has(r)) return reqToKey.get(r)!;
  }
  return '';
}
