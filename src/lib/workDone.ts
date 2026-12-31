import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { Prisma } from '@prisma/client';
import { authOptions } from '@/lib/auth';
import { can, isAdminOrDirectorRole } from '@/lib/access';
import { currentSite, prisma } from '@/lib/prisma';
import { canManageProjectsAndTopicsNormally, canUserFillNode, getGroupOrgNodeId, getNodesUserCanFill } from '@/lib/org';
import { resolveGroupWork } from '@/lib/groupWorkItem';
import { workerPay } from '@/lib/otWages';
import { driverAsPayRow, plannedDriversByGroup } from '@/lib/plannedDrivers';
import { SafetyStop as Stop } from '@/lib/safetyStore';
import { requisitionStatus, toolCost, usedQuantity } from '@/lib/toolRequisition';
import { groupWorkOptions, workerWorkKey } from '@/lib/workOptions';
import {
  boqRate, lineProblem, normalUnit, RA_KINDS, shareCost, standardDirect, totalQty, WORK_DONE_SITE,
  type BoqRow, type EntryRow, type MeasureLine, type RaKind, type WorkCost,
} from '@/lib/workDoneTypes';

type User = { id: string; systemRole: string; name: string };

// ---------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------
/** Sets up the BOQ and Rate Analysis: Director, and whoever manages Projects & Topics. */
export async function canManageBoqNormally(user: { id: string; systemRole: string }) {
  return currentSite() === WORK_DONE_SITE && (isAdminOrDirectorRole(user.systemRole) || (await canManageProjectsAndTopicsNormally(user)));
}
const canManageBoq = async (user: User) => currentSite() === WORK_DONE_SITE && can(user, 'boqManage', () => canManageBoqNormally(user));

/** Opens the record: the same people, and every head. */
export async function canSeeWorkDoneNormally(user: { id: string; systemRole: string }) {
  if (currentSite() !== WORK_DONE_SITE) return false;
  return (await canManageBoqNormally(user)) || (await prisma.orgNode.count({ where: { heads: { some: { userId: user.id } } } })) > 0;
}

export async function workDoneSession(need: 'see' | 'manage' = 'see') {
  const session = await getServerSession(authOptions);
  if (!session) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const;
  const user: User = { id: (session.user as any).id, systemRole: (session.user as any).role, name: session.user?.name ?? '' };
  const manage = await canManageBoq(user);
  const see = manage || (currentSite() === WORK_DONE_SITE && (await can(user, 'workDone', () => canSeeWorkDoneNormally(user))));
  if (need === 'manage' ? !manage : !see) {
    const error = need === 'manage' ? 'Only Admin, Director and the project heads can change the BOQ.' : 'Work Done is for unit and section heads.';
    return { user, manage, error: NextResponse.json({ error }, { status: 403 }) } as const;
  }
  return { user, manage } as const;
}

/** Which units' measurements this person may check: those under a section or division they head; everyone's for the BOQ side. */
async function checkRule(user: User, manage: boolean): Promise<(nodeId: string, createdById: string) => boolean> {
  const nodes = new Map((await prisma.orgNode.findMany({ select: { id: true, parentId: true, heads: { select: { userId: true } } } })).map((n) => [n.id, n]));
  return (nodeId, createdById) => {
    // The person who measured can't check their own work.
    if (createdById === user.id) return false;
    if (manage || isAdminOrDirectorRole(user.systemRole)) return true;
    for (let up = nodes.get(nodeId)?.parentId; up; up = nodes.get(up)?.parentId) if (nodes.get(up)?.heads.some((h) => h.userId === user.id)) return true;
    return false;
  };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------
export async function boqRows(where: Prisma.BoqItemWhereInput): Promise<BoqRow[]> {
  const rows = await prisma.boqItem.findMany({ where, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }], include: { raLines: { orderBy: { order: 'asc' } }, _count: { select: { entries: true } } } });
  return rows.map(({ _count, createdAt, order, raLines, ...i }) => ({
    ...i, used: _count.entries > 0,
    raLines: raLines.map((l) => ({ kind: l.kind as RaKind, description: l.description, unit: l.unit, quantity: l.quantity, rate: l.rate })),
  }));
}

const GROUP = {
  workDistribution: { select: { distributionDate: true, status: true } },
  orgNode: { select: { id: true, name: true } },
  workers: { include: { worker: { select: { name: true } } } },
  tools: true,
  workDone: { orderBy: { createdAt: 'asc' as const }, include: { lines: { orderBy: { order: 'asc' as const } }, boqItem: { include: { raLines: true } } } },
  sourceEntry: {
    select: {
      topic: true, manpowerLines: true, orgNode: { select: { id: true, name: true } },
      linkedTopic: { select: { name: true, project: { select: { id: true, name: true } } } },
      items: { orderBy: { order: 'asc' as const }, select: { id: true, text: true, manpowerLines: true } },
      manpowerRequisitions: { orderBy: { order: 'asc' as const }, select: { id: true, driverVehicleId: true, manpowerLabel: true, quantity: true, purpose: true, targetOrgNode: { select: { name: true } } } },
    },
  },
} satisfies Prisma.WorkDistributionGroupInclude;
type Group = Prisma.WorkDistributionGroupGetPayload<{ include: typeof GROUP }>;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Each work's workers and materials for the day, and what is on no work item. */
function dayCosts(g: Group, drivers: ReturnType<typeof driverAsPayRow>[]) {
  const { options, reqToKey } = groupWorkOptions(g.sourceEntry?.items ?? [], g.sourceEntry?.manpowerRequisitions ?? []);
  const costs = new Map<string, WorkCost & { noWage: number; noRate: number; waiting: number; open: number }>();
  const blank = () => ({ labour: 0, material: 0, workers: 0, notes: [] as string[], noWage: 0, noRate: 0, waiting: 0, open: 0 });
  for (const o of options) costs.set(o.key, blank());
  const loose = blank();

  const pay = (key: string, w: Parameters<typeof workerPay>[0]) => {
    const c = costs.get(key) ?? loose;
    const amount = workerPay(w);
    if (amount == null) c.noWage++;
    c.labour += amount ?? 0;
    c.workers++;
  };
  for (const w of g.workers) {
    if (w.onLeave || w.transferStatus === 'PENDING' || (w.share === 0 && !w.otHours)) continue;
    pay(workerWorkKey(w, options, reqToKey), w);
  }
  // A driver named as labour belongs to the work item that names them.
  for (const d of drivers) {
    const name = d.worker.name.trim().toLowerCase();
    pay(options.find((o) => o.manpowerLines.some((l) => l.replace(/\s*\(\d+\)\s*$/, '').trim().toLowerCase() === name))?.key ?? '', d);
  }
  for (const t of g.tools) {
    const c = costs.get(`item:${t.entryItemId}`) ?? loose;
    const status = requisitionStatus(t);
    if (status === 'REQUESTED') c.waiting++;
    else if (status === 'ISSUED') c.open++;
    if (t.rate == null && usedQuantity(t) > 0) c.noRate++;
    c.material += toolCost(t) ?? 0;
  }
  for (const c of costs.values()) {
    if (c.noWage) c.notes.push(`${plural(c.noWage, 'worker')} with no wage in Master Data left out.`);
    if (c.noRate) c.notes.push(`${plural(c.noRate, 'material')} with no rate left out.`);
    if (c.waiting) c.notes.push(`${plural(c.waiting, 'material')} still to be issued.`);
    if (c.open) c.notes.push(`${plural(c.open, 'issued material')} with no return recorded, so counted as fully used.`);
  }
  return { options, reqToKey, costs, loose: { workers: loose.workers, labour: loose.labour, material: loose.material } };
}

async function readGroups(where: Prisma.WorkDistributionGroupWhereInput, mayCheck: Awaited<ReturnType<typeof checkRule>>) {
  const groups = await prisma.workDistributionGroup.findMany({ where, include: GROUP });
  const planned = await plannedDriversByGroup(groups);
  return groups.map((g) => {
    const day = dayCosts(g, (planned.get(g.id) ?? []).map(driverAsPayRow));
    const node = g.sourceEntry?.orgNode ?? g.orgNode;
    const site = g.sourceEntry ? g.sourceEntry.linkedTopic?.name ?? g.sourceEntry.topic ?? '' : g.siteLocation;
    const rows = g.workDone.map((e) => {
      const lines: MeasureLine[] = e.lines.map(({ description, deduct, nos, length, breadth, height, factor }) => ({ description, deduct, nos, length, breadth, height, factor }));
      const boq = { ...e.boqItem, raLines: e.boqItem.raLines.map((l) => ({ ...l, kind: l.kind as RaKind })) };
      return {
        e, lines, quantity: totalQty(lines, e.boqItem.unit), standard: standardDirect(boq)?.total || boqRate(boq),
        workKey: e.entryItemId ? `item:${e.entryItemId}` : (e.workRequisitionId && day.reqToKey.get(e.workRequisitionId)) || '',
      };
    });
    const costOf = new Map<string, ReturnType<typeof shareCost>>();
    for (const key of new Set(rows.map((r) => r.workKey)))
      costOf.set(key, shareCost(day.costs.get(key), rows.filter((r) => r.workKey === key).map((r) => ({ id: r.e.id, quantity: r.quantity, machineryCost: r.e.machineryCost, standard: r.standard }))));
    const entries: EntryRow[] = rows.map(({ e, lines, quantity, workKey }) => ({
      id: e.id, groupId: g.id, boqItemId: e.boqItemId, date: g.workDistribution.distributionDate.toISOString().slice(0, 10), site, unitName: node.name, workKey,
      workText: day.options.find((o) => o.key === workKey)?.label ?? e.workText, machineryCost: e.machineryCost, remarks: e.remarks, createdBy: e.createdBy, checkedBy: e.checkedBy,
      canCheck: mayCheck(node.id, e.createdById), locked: g.workDistribution.status === 'PUBLISHED', lines, quantity, ...costOf.get(workKey)!.get(e.id)!,
    }));
    return { id: g.id, nodeId: node.id, project: g.sourceEntry?.linkedTopic?.project ?? null, works: day.options.map((o) => ({ key: o.key, label: o.label })), loose: day.loose, entries };
  });
}

/** One project's BOQ with every measurement, oldest first. */
export async function projectRecord(projectId: string, user: User, manage: boolean) {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true, name: true } });
  if (!project) return null;
  const [items, groups] = await Promise.all([boqRows({ projectId }), readGroups({ workDone: { some: { boqItem: { projectId } } } }, await checkRule(user, manage))]);
  const mine = new Set(items.map((i) => i.id));
  const entries = groups.flatMap((g) => g.entries).filter((e) => mine.has(e.boqItemId)).sort((a, b) => a.date.localeCompare(b.date) || a.site.localeCompare(b.site));
  return { project, items, entries };
}

/** Day-end entry: the measurements of the groups this person can fill, and the BOQ items to pick from. */
export async function dayRecord(distId: string, user: User, manage: boolean) {
  const all = await can(user, 'workDistributionManage', isAdminOrDirectorRole(user.systemRole));
  const mine = all ? null : new Set((await getNodesUserCanFill(user.id, user.systemRole)).map((n) => n.id));
  const [groups, boq, projects, measured] = await Promise.all([
    readGroups({ workDistributionId: distId }, await checkRule(user, manage)),
    boqRows({ active: true }),
    prisma.project.findMany({ select: { id: true, name: true }, orderBy: { order: 'asc' } }),
    prisma.workDoneEntry.findMany({ select: { boqItemId: true, boqItem: { select: { unit: true } }, lines: true } }),
  ]);
  const done: Record<string, number> = {};
  for (const m of measured) done[m.boqItemId] = (done[m.boqItemId] ?? 0) + totalQty(m.lines, m.boqItem.unit);
  return { groups: Object.fromEntries(groups.filter((g) => !mine || mine.has(g.nodeId)).map((g) => [g.id, g])), boq, projects, done };
}

/** Measurements waiting for this person to check. */
export async function toCheckCount(user: User, manage: boolean) {
  const mayCheck = await checkRule(user, manage);
  const rows = await prisma.workDoneEntry.findMany({ where: { checkedAt: null }, select: { createdById: true, group: { select: { orgNodeId: true, sourceEntry: { select: { orgNodeId: true } } } } } });
  return rows.filter((r) => mayCheck(r.group.sourceEntry?.orgNodeId ?? r.group.orgNodeId, r.createdById)).length;
}

/** Deleting a project, plan, roster or group must not take measured work with it. */
export const hasWorkDone = async (where: Prisma.WorkDoneEntryWhereInput) => (await prisma.workDoneEntry.count({ where })) > 0;

// ---------------------------------------------------------------------------
// Changing
// ---------------------------------------------------------------------------
const text = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ');
function figure(v: unknown, what: string): number | null {
  if (v === '' || v == null) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Stop(`${what} must be a number, 0 or more.`);
  return n;
}
function needed(v: unknown, what: string): number {
  const n = figure(v, what);
  if (n == null) throw new Stop(`Enter the ${what}.`);
  return n;
}

export async function addBoqItems(body: any) {
  const projectId = String(body?.projectId ?? '');
  if (!(await prisma.project.count({ where: { id: projectId } }))) throw new Stop('Pick the project.');
  const raw: any[] = Array.isArray(body.items) ? body.items : [];
  if (raw.length === 0) throw new Stop('Add at least one BOQ item.');
  if (raw.length > 1000) throw new Stop('Add at most 1,000 items at a time.');
  const last = (await prisma.boqItem.aggregate({ where: { projectId }, _max: { order: true } }))._max.order ?? 0;
  const data = raw.map((i, k) => {
    const at = raw.length > 1 ? `Row ${k + 1}: ` : '';
    const description = text(i?.description);
    const unit = normalUnit(text(i?.unit));
    if (!description) throw new Stop(`${at}enter the description.`);
    if (!unit) throw new Stop(`${at}enter the unit.`);
    return { projectId, order: last + k + 1, heading: text(i.heading), itemNo: text(i.itemNo), description, unit, quantity: needed(i.quantity, `${at}BOQ qty`), rate: figure(i.rate, `${at}Rate`) };
  });
  await prisma.boqItem.createMany({ data });
  return { added: data.length };
}

export async function editBoqItem(id: string, body: any) {
  const item = await prisma.boqItem.findUnique({ where: { id }, include: { _count: { select: { entries: true } } } });
  if (!item) throw new Stop('This BOQ item is no longer there.', 404);
  const data: Prisma.BoqItemUpdateInput = {};
  if (body.heading !== undefined) data.heading = text(body.heading);
  if (body.itemNo !== undefined) data.itemNo = text(body.itemNo);
  if (body.description !== undefined && !(data.description = text(body.description))) throw new Stop('Enter the description.');
  if (body.unit !== undefined) {
    const unit = normalUnit(text(body.unit));
    if (!unit) throw new Stop('Enter the unit.');
    if (unit !== item.unit && item._count.entries) throw new Stop('Work is already measured in this unit, so it can’t be changed.', 409);
    data.unit = unit;
  }
  if (body.quantity !== undefined) data.quantity = needed(body.quantity, 'BOQ qty');
  if (body.rate !== undefined) data.rate = figure(body.rate, 'Rate');
  if (body.active !== undefined) data.active = !!body.active;
  for (const [k, label] of [['toolsPct', 'Tools and wastage %'], ['waterPct', 'Water %'], ['profitPct', 'Profit and overhead %']] as const)
    if (body[k] !== undefined) data[k] = needed(body[k], label);
  if (body.raFor !== undefined) {
    const n = needed(body.raFor, 'quantity analysed');
    if (n <= 0) throw new Stop('The quantity analysed must be more than 0.');
    data.raFor = n;
  }
  if (body.raLines !== undefined) {
    if (!Array.isArray(body.raLines)) throw new Stop('Rate Analysis lines must be a list.');
    const lines = body.raLines.map((l: any, k: number) => {
      const kind = RA_KINDS.find((x) => x.key === l?.kind)?.key;
      const description = text(l?.description);
      if (!kind || !description) throw new Stop(`Rate Analysis line ${k + 1}: enter the description.`);
      return { order: k, kind, description, unit: text(l.unit), quantity: needed(l.quantity, `qty of ${description}`), rate: needed(l.rate, `rate of ${description}`) };
    });
    data.raLines = { deleteMany: {}, create: lines };
  }
  await prisma.boqItem.update({ where: { id }, data });
  return {};
}

export async function deleteBoqItem(id: string) {
  if (await hasWorkDone({ boqItemId: id })) throw new Stop('Work is already measured against this item, so it must stay. Deactivate it instead.', 409);
  await prisma.boqItem.deleteMany({ where: { id } });
  return {};
}

function readLines(raw: unknown, unit: string) {
  const list: any[] = Array.isArray(raw) ? raw : [];
  if (list.length === 0) throw new Stop('Add at least one measurement.');
  const lines: MeasureLine[] = list.map((l, k) => {
    const n = (key: string) => (l?.[key] === '' || l?.[key] == null ? null : Number(l[key]));
    const line = { description: text(l?.description), deduct: !!l?.deduct, nos: n('nos'), length: n('length'), breadth: n('breadth'), height: n('height'), factor: n('factor') };
    const problem = lineProblem(line, unit);
    if (problem) throw new Stop(`Line ${k + 1}: ${problem}`);
    return line;
  });
  if (totalQty(lines, unit) <= 0) throw new Stop('The deductions are as much as the work measured.');
  return lines;
}

async function mayFill(groupId: string, user: User) {
  const group = await prisma.workDistributionGroup.findUnique({ where: { id: groupId }, select: { workDistribution: { select: { status: true } } } });
  const nodeId = group && (await getGroupOrgNodeId(groupId));
  if (!group || !nodeId) throw new Stop('This site is no longer on the roster.', 404);
  if (!(await canUserFillNode(user, nodeId))) throw new Stop('You are not the head responsible for this unit/section.', 403);
  if (group.workDistribution.status === 'PUBLISHED') throw new Stop('Roster is published and locked.', 423);
}

/** Adds a measurement (no id) or changes one. */
export async function saveEntry(id: string | null, body: any, user: User) {
  const old = id ? await prisma.workDoneEntry.findUnique({ where: { id } }) : null;
  if (id && !old) throw new Stop('This measurement is no longer there.', 404);
  const groupId = old?.groupId ?? String(body?.groupId ?? '');
  await mayFill(groupId, user);

  const boq = await prisma.boqItem.findUnique({ where: { id: String(body?.boqItemId ?? '') } });
  if (!boq || (!boq.active && boq.id !== old?.boqItemId)) throw new Stop('Pick the BOQ item.');
  const lines = readLines(body.lines, boq.unit);
  const machineryCost = figure(body.machineryCost, 'Machinery cost');
  const remarks = text(body.remarks) || null;

  // The work can't be changed once measured: delete and measure again.
  let place = { entryItemId: old?.entryItemId ?? null, workRequisitionId: old?.workRequisitionId ?? null };
  let workText = old?.workText ?? '';
  if (!old) {
    const work = await resolveGroupWork(groupId, body.work);
    if ('error' in work) throw new Stop(work.error);
    if (!work.entryItemId && !work.workRequisitionId) throw new Stop('Pick the work item.');
    place = work;
    workText = work.entryItemId
      ? (await prisma.sectionEntryItem.findUniqueOrThrow({ where: { id: work.entryItemId } })).text
      : text((await prisma.manpowerRequisition.findUniqueOrThrow({ where: { id: work.workRequisitionId! } })).purpose) || 'Requisition work';
  }

  return prisma.$transaction(async (tx) => {
    // One at a time per site, so the same item can't be measured twice at once.
    await tx.$queryRaw`SELECT id FROM work_distribution_groups WHERE id = ${groupId} FOR UPDATE`;
    if (await tx.workDoneEntry.count({ where: { groupId, boqItemId: boq.id, ...place, ...(id ? { id: { not: id } } : {}) } }))
      throw new Stop('This BOQ item is already measured for this work today. Edit that one to add more lines.', 409);
    const rows = lines.map((l, order) => ({ ...l, order }));
    if (!old) return { id: (await tx.workDoneEntry.create({ data: { groupId, boqItemId: boq.id, ...place, workText, machineryCost, remarks, createdById: user.id, createdBy: user.name, lines: { create: rows } } })).id };
    const free = await tx.workDoneEntry.updateMany({ where: { id: old.id, checkedAt: null }, data: { boqItemId: boq.id, machineryCost, remarks, createdById: user.id, createdBy: user.name } });
    if (!free.count) throw new Stop(`${old.checkedBy ?? 'Someone'} has checked this measurement. Ask them to undo the check first.`, 409);
    await tx.workDoneLine.deleteMany({ where: { entryId: old.id } });
    await tx.workDoneLine.createMany({ data: rows.map((l) => ({ ...l, entryId: old.id })) });
    return { id: old.id };
  });
}

export async function deleteEntry(id: string, user: User) {
  const old = await prisma.workDoneEntry.findUnique({ where: { id } });
  if (!old) throw new Stop('This measurement is already deleted.', 404);
  await mayFill(old.groupId, user);
  if (!(await prisma.workDoneEntry.deleteMany({ where: { id, checkedAt: null } })).count) throw new Stop(`${old.checkedBy ?? 'Someone'} has checked this measurement. Ask them to undo the check first.`, 409);
  return {};
}

/** The section head's check. Works after the roster is published too. */
export async function checkEntry(id: string, checked: boolean, user: User, manage: boolean) {
  const e = await prisma.workDoneEntry.findUnique({ where: { id }, select: { groupId: true, createdById: true } });
  const nodeId = e && (await getGroupOrgNodeId(e.groupId));
  if (!e || !nodeId) throw new Stop('This measurement is no longer there.', 404);
  if (!(await checkRule(user, manage))(nodeId, e.createdById))
    throw new Stop(e.createdById === user.id ? 'Someone other than the person who measured must check it.' : 'Only the section head or the project side can check this.', 403);
  await prisma.workDoneEntry.update({ where: { id }, data: checked ? { checkedBy: user.name, checkedAt: new Date() } : { checkedBy: null, checkedAt: null } });
  return {};
}
