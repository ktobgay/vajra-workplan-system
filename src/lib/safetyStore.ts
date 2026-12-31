import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { Prisma } from '@prisma/client';
import { authOptions } from '@/lib/auth';
import { can } from '@/lib/access';
import { currentSite, prisma } from '@/lib/prisma';
import { attendanceRoster } from '@/lib/dailyAttendance';
import { isConstructionSafetySupervisionHead } from '@/lib/org';
import { stockLevel } from '@/lib/storeStock';
import { getClaimedQuantities } from '@/lib/toolStock';
import { ALL_SIZES, byItem, r3, SAFETY_STORE_SITE, type PersonKind, type SafetyItemRow, type SafetyMovementRow, type SafetyPerson, type SafetyStoreData } from '@/lib/safetyStoreTypes';

type Tx = Prisma.TransactionClient;

/** A mistake to show the person, with its HTTP status. */
export class SafetyStop extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

/** Construction & Safety Supervision head, Admin and Director, unless Access Control says otherwise. */
export async function canUseSafetyStoreNormally(user: { id: string; systemRole: string }) {
  return currentSite() === SAFETY_STORE_SITE && isConstructionSafetySupervisionHead(user);
}
export async function canUseSafetyStore(user: { id: string; systemRole: string }) {
  return currentSite() === SAFETY_STORE_SITE && can(user, 'safetyStore', () => canUseSafetyStoreNormally(user));
}

export async function safetySession() {
  const session = await getServerSession(authOptions);
  if (!session) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const;
  const user = { id: (session.user as any).id as string, systemRole: (session.user as any).role as string, name: session.user?.name ?? '' };
  if (!(await canUseSafetyStore(user))) {
    return { user, error: NextResponse.json({ error: 'Only the Construction & Safety Supervision head can use the Safety Store.' }, { status: 403 }) } as const;
  }
  return { user } as const;
}

/** Runs a change and turns a SafetyStop into its message. */
export async function answer(run: () => Promise<object>) {
  try {
    return NextResponse.json({ ok: true, ...(await run()) });
  } catch (e) {
    if (e instanceof SafetyStop) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

// ---------------------------------------------------------------------------
// The old "Safety Store" unit under Store & Procurement. On VCSC-2 its items
// are out of that section's lists; its head brings them over once.
// ---------------------------------------------------------------------------
export async function oldSafetyNodeIds(): Promise<string[]> {
  if (currentSite() !== SAFETY_STORE_SITE) return [];
  const rows = await prisma.orgNode.findMany({ where: { name: 'Safety Store', parent: { name: 'Store & Procurement Section' } }, select: { id: true } });
  return rows.map((r) => r.id);
}

/** Prisma filter for Store & Procurement items without the old Safety Store's. */
export async function notSafetyItems(): Promise<Prisma.ToolEquipmentWhereInput> {
  const ids = await oldSafetyNodeIds();
  return ids.length ? { OR: [{ orgNodeId: null }, { orgNodeId: { notIn: ids } }] } : {};
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------
async function sums(db: Tx, itemIds?: string[]) {
  const rows = await db.safetyMovement.groupBy({ by: ['itemId', 'kind'], where: itemIds ? { itemId: { in: itemIds } } : {}, _sum: { quantity: true } });
  const of = (id: string, kind: string) => r3(rows.find((r) => r.itemId === id && r.kind === kind)?._sum.quantity ?? 0);
  return (id: string) => ({ received: of(id, 'RECEIVE'), issued: of(id, 'ISSUE') });
}

export async function safetyItems(): Promise<SafetyItemRow[]> {
  const [items, sumOf] = await Promise.all([prisma.safetyItem.findMany(), sums(prisma)]);
  return items
    .map((i) => {
      const s = sumOf(i.id);
      const balance = r3(i.openingQty + s.received - s.issued);
      return {
        id: i.id, description: i.description, size: i.size, openingQty: i.openingQty, unit: i.unit, ...s, balance, rate: i.rate, minStock: i.minStock, remarks: i.remarks, active: i.active,
        level: stockLevel({ quantity: balance, checkedOutCount: 0, minStock: i.minStock }),
      };
    })
    .sort(byItem);
}

export async function safetyAlerts() {
  const active = (await safetyItems()).filter((i) => i.active);
  return { out: active.filter((i) => i.level === 'OUT').length, low: active.filter((i) => i.level === 'LOW').length };
}

/** Everyone on the attendance roster: management, workers and drivers. */
async function currentPeople(): Promise<SafetyPerson[]> {
  const sections = await attendanceRoster();
  return sections.flatMap((s) => s.people.map((p) => ({ id: `${p.kind}:${p.id}`, kind: p.kind, name: p.name, eid: p.eid, detail: p.detail, current: true })));
}

export async function safetyStoreData(): Promise<SafetyStoreData> {
  const oldIds = await oldSafetyNodeIds();
  const [items, moves, people, oldItems] = await Promise.all([
    safetyItems(),
    prisma.safetyMovement.findMany({ include: { item: { select: { description: true, size: true } } }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
    currentPeople(),
    oldIds.length ? prisma.toolEquipment.count({ where: { orgNodeId: { in: oldIds }, active: true } }) : 0,
  ]);
  const movements: SafetyMovementRow[] = moves.map((m) => ({
    id: m.id, kind: m.kind as SafetyMovementRow['kind'], itemId: m.itemId, description: m.item.description, size: m.item.size, date: m.date.toISOString().slice(0, 10),
    quantity: m.quantity, rate: m.rate, remarks: m.remarks, personKey: m.personId ? `${m.personKind}:${m.personId}` : null, personName: m.personName, personDetail: m.personDetail, createdBy: m.createdBy,
  }));
  // People who have left keep their record.
  const known = new Set(people.map((p) => p.id));
  for (const m of movements) {
    if (!m.personKey || known.has(m.personKey)) continue;
    known.add(m.personKey);
    people.push({ id: m.personKey, kind: m.personKey.split(':')[0] as PersonKind, name: m.personName ?? '', eid: null, detail: m.personDetail ?? '', current: false });
  }
  return { items, movements, people, oldItems };
}

// ---------------------------------------------------------------------------
// Changing. Every change to stock locks its items first, so two people saving
// at once can't issue the same piece twice.
// ---------------------------------------------------------------------------
const text = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ');
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function amount(v: unknown, what: string): number {
  const n = v === '' || v == null ? 0 : Number(v);
  if (!Number.isFinite(n) || n < 0) throw new SafetyStop(`${what} must be 0 or more.`);
  return n;
}
const optional = (v: unknown, what: string) => (v === '' || v == null ? null : amount(v, what));

const lock = (tx: Tx, ids: string[]) => tx.$queryRaw`SELECT id FROM safety_items WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
/** One at a time for adding and renaming items, so the same item can't be added twice. */
const lockNames = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(727401)`;

async function clash(tx: Tx, description: string, size: string, exceptId?: string) {
  const rows = await tx.safetyItem.findMany({ where: { description: { equals: description, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
  return rows.find((r) => same(r.size, size));
}

export const addItem = (body: any) =>
  prisma.$transaction(async (tx) => {
    const description = text(body?.description);
    const size = text(body?.size);
    if (!description) throw new SafetyStop('Enter the description.');
    const data = { openingQty: amount(body.openingQty, 'Qty'), unit: text(body.unit).slice(0, 20) || null, rate: amount(body.rate, 'Rate'), minStock: optional(body.minStock, 'Min. level'), remarks: text(body.remarks) || null };
    await lockNames(tx);
    if (await clash(tx, description, size)) throw new SafetyStop(`${description}${size ? ` (${size})` : ''} is already in the Safety Store. Use Receive to add more of it.`, 409);
    return { item: await tx.safetyItem.create({ data: { description, size, ...data } }) };
  });

export const editItem = (id: string, body: any) =>
  prisma.$transaction(async (tx) => {
    await lockNames(tx);
    await lock(tx, [id]);
    const item = await tx.safetyItem.findUnique({ where: { id } });
    if (!item) throw new SafetyStop('This item is no longer there.', 404);
    const data: Prisma.SafetyItemUpdateInput = {};
    if (body.description !== undefined || body.size !== undefined) {
      const description = body.description !== undefined ? text(body.description) : item.description;
      const size = body.size !== undefined ? text(body.size) : item.size;
      if (!description) throw new SafetyStop('The description cannot be blank.');
      if (await clash(tx, description, size, id)) throw new SafetyStop(`${description}${size ? ` (${size})` : ''} is already in the Safety Store.`, 409);
      Object.assign(data, { description, size });
    }
    if (body.rate !== undefined) data.rate = amount(body.rate, 'Rate');
    if (body.minStock !== undefined) data.minStock = optional(body.minStock, 'Min. level');
    if (body.unit !== undefined) data.unit = text(body.unit).slice(0, 20) || null;
    if (body.remarks !== undefined) data.remarks = text(body.remarks) || null;
    if (body.active !== undefined) data.active = !!body.active;
    if (body.openingQty !== undefined) {
      const openingQty = amount(body.openingQty, 'Opening qty');
      const s = (await sums(tx, [id]))(id);
      if (r3(openingQty + s.received - s.issued) < 0) throw new SafetyStop(`${s.issued} already issued, so the opening qty can't be less than ${r3(s.issued - s.received)}.`);
      data.openingQty = openingQty;
    }
    return { item: await tx.safetyItem.update({ where: { id }, data }) };
  });

export const deleteItem = (id: string) =>
  prisma.$transaction(async (tx) => {
    await lock(tx, [id]);
    if (await tx.safetyMovement.count({ where: { itemId: id } })) throw new SafetyStop('This item has been received or issued, so its record must stay. Deactivate it instead.', 409);
    await tx.safetyItem.deleteMany({ where: { id } });
    return {};
  });

/** Receives into the store, or issues to one or more people (each gets every line). */
export async function addMovements(body: any, by: string) {
  const kind = body?.kind === 'ISSUE' ? 'ISSUE' : body?.kind === 'RECEIVE' ? 'RECEIVE' : null;
  if (!kind) throw new SafetyStop('Choose receive or issue.');
  const day = String(body.date ?? '');
  const date = new Date(`${day}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) throw new SafetyStop('Pick the date.');

  const raw: any[] = Array.isArray(body.lines) ? body.lines : [];
  if (raw.length === 0) throw new SafetyStop('Add at least one item.');
  const lines = raw.map((l, i) => {
    const quantity = Number(l?.quantity);
    if (!l?.itemId) throw new SafetyStop(`Line ${i + 1}: pick the description and size.`);
    if (!Number.isInteger(quantity) || quantity <= 0) throw new SafetyStop(`Line ${i + 1}: qty must be a whole number, 1 or more.`);
    return { itemId: String(l.itemId), quantity, rate: kind === 'RECEIVE' ? amount(l.rate, `Line ${i + 1}: rate`) : 0, remarks: text(l.remarks) || null };
  });

  let people: (SafetyPerson | null)[] = [null];
  if (kind === 'ISSUE') {
    const wanted = new Set<string>(Array.isArray(body.people) ? body.people.map(String) : []);
    if (wanted.size === 0) throw new SafetyStop('Pick who the PPE is issued to.');
    const found = (await currentPeople()).filter((p) => wanted.has(p.id));
    if (found.length !== wanted.size) throw new SafetyStop('Someone you picked is no longer on the list. Reload the page and pick again.');
    people = found;
  }

  return prisma.$transaction(async (tx) => {
    const ids = [...new Set(lines.map((l) => l.itemId))];
    await lock(tx, ids);
    const items = new Map((await tx.safetyItem.findMany({ where: { id: { in: ids }, active: true } })).map((i) => [i.id, i]));
    if (items.size !== ids.length) throw new SafetyStop('An item you picked is no longer in the Safety Store.', 404);
    if (kind === 'ISSUE') {
      const sumOf = await sums(tx, ids);
      for (const id of ids) {
        const item = items.get(id)!;
        const s = sumOf(id);
        const left = r3(item.openingQty + s.received - s.issued);
        const need = lines.filter((l) => l.itemId === id).reduce((n, l) => n + l.quantity, 0) * people.length;
        if (need > left) throw new SafetyStop(`Only ${left} of ${item.description}${item.size ? ` (${item.size})` : ''} in the store, but ${need} needed.`, 409);
      }
    } else {
      // The newest rate becomes the store's rate.
      for (const l of lines) await tx.safetyItem.update({ where: { id: l.itemId }, data: { rate: l.rate } });
    }
    await tx.safetyMovement.createMany({
      data: people.flatMap((p) =>
        lines.map((l) => ({
          kind, date, createdBy: by, itemId: l.itemId, quantity: l.quantity, remarks: l.remarks,
          rate: kind === 'ISSUE' ? items.get(l.itemId)!.rate : l.rate,
          ...(p ? { personKind: p.kind, personId: p.id.slice(p.kind.length + 1), personName: p.name, personDetail: p.detail || null } : {}),
        }))
      ),
    });
    return { saved: lines.length * people.length };
  });
}

/** Takes back a wrong entry; stock follows. */
export const deleteMovement = (id: string) =>
  prisma.$transaction(async (tx) => {
    const found = await tx.safetyMovement.findUnique({ where: { id } });
    if (!found) throw new SafetyStop('This entry is already deleted.', 404);
    await lock(tx, [found.itemId]);
    if (found.kind === 'RECEIVE') {
      const item = await tx.safetyItem.findUniqueOrThrow({ where: { id: found.itemId } });
      const s = (await sums(tx, [item.id]))(item.id);
      const left = r3(item.openingQty + s.received - s.issued);
      if (left < found.quantity) throw new SafetyStop(`Only ${left} of these are still in the store; the rest were issued. Delete those issues first.`, 409);
    }
    await tx.safetyMovement.deleteMany({ where: { id } });
    return {};
  });

/** Brings the old Safety Store's active items over, once each: what is on hand becomes the opening qty. */
export async function bringOldItems() {
  const nodes = await oldSafetyNodeIds();
  const claimed = await getClaimedQuantities();
  const norm = new Map(ALL_SIZES.map((s) => [s.toLowerCase(), s]));
  return prisma.$transaction(async (tx) => {
    await lockNames(tx);
    const old = nodes.length ? await tx.toolEquipment.findMany({ where: { orgNodeId: { in: nodes }, active: true }, orderBy: { order: 'asc' } }) : [];
    for (const t of old) {
      // A specification that is a size goes to Size; anything else stays with the description.
      const spec = text(t.specification);
      const size = norm.get(spec.toLowerCase()) ?? '';
      const description = size || !spec ? text(t.name) : `${text(t.name)} - ${spec}`;
      const qty = Math.max(0, r3((t.quantity ?? 0) - (claimed.get(t.id) ?? 0)));
      const there = await clash(tx, description, size);
      if (there) await tx.safetyItem.update({ where: { id: there.id }, data: { openingQty: { increment: qty }, active: true } });
      else await tx.safetyItem.create({ data: { description, size, openingQty: qty, unit: text(t.unit).slice(0, 20) || null, rate: t.rate ?? 0, minStock: t.minStock, remarks: t.remark } });
      await tx.toolEquipment.update({ where: { id: t.id }, data: { active: false } });
    }
    return { brought: old.length };
  }, { timeout: 30000 });
}
