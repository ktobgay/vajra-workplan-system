import { NextResponse } from 'next/server';
import { itemKey } from '@/lib/storeStock';
import { ensureItemCodes, generateItemCode } from '@/lib/itemCode';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canManageStoreProcurementMasterData } from '@/lib/org';
import { getClaimedQuantities } from '@/lib/toolStock';
import { notSafetyItems } from '@/lib/safetyStore';

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const activeOnly = searchParams.get('activeOnly') === '1';
  const orgNodeId = searchParams.get('orgNodeId');

  await ensureItemCodes();
  const where: any = { AND: [await notSafetyItems()] };
  if (activeOnly) where.active = true;
  // Scoped read: a store's own tools/equipment plus anything left unscoped
  // (shared company-wide) — same "global + relevant node" rule already used
  // for Manpower Types. No orgNodeId param = unfiltered (Master Data admin
  // screen, and the Work Distribution tool picker, which shows every store
  // grouped rather than filtering to one).
  if (orgNodeId) where.OR = [{ orgNodeId }, { orgNodeId: null }];

  const rows = await prisma.toolEquipment.findMany({
    where,
    include: { orgNode: { select: { id: true, name: true } } },
    orderBy: { order: 'asc' },
  });

  // "checkedOutCount" is the total quantity currently claimed (not just the
  // number of requisitions) — pending requests reserve what they asked for,
  // issued ones hold what was issued, until the return is recorded.
  const claimed = await getClaimedQuantities();
  const withAvailability = rows.map((r) => ({ ...r, checkedOutCount: claimed.get(r.id) ?? 0 }));
  return NextResponse.json(withAvailability);
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { name, specification, remark, rate, quantity, unit, orgNodeId, minStock } = await req.json();
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });

  const allowed = await canManageStoreProcurementMasterData({ id: (session.user as any).id });
  if (!allowed) {
    return NextResponse.json({ error: 'Only the Store & Procurement Section head can manage this — not even Admin or Director.' }, { status: 403 });
  }

  // Already in this store (same name + specification)? Add the quantity to it
  // instead of making a second copy.
  const qty = quantity === '' || quantity === null || quantity === undefined ? null : Number(quantity);
  const sameStore = await prisma.toolEquipment.findMany({ where: { orgNodeId: orgNodeId || null } });
  const match = sameStore.find((t) => itemKey(t.name, t.specification) === itemKey(name, specification));
  if (match) {
    const merged = await prisma.toolEquipment.update({
      where: { id: match.id },
      data: {
        active: true,
        quantity: qty == null ? match.quantity : (match.quantity ?? 0) + qty,
        ...(rate !== '' && rate != null ? { rate: Number(rate) } : {}),
        ...(unit ? { unit } : {}),
      },
      include: { orgNode: { select: { id: true, name: true } } },
    });
    return NextResponse.json({ ...merged, mergedInto: true }, { status: 200 });
  }

  const count = await prisma.toolEquipment.count();
  const row = await prisma.toolEquipment.create({
    data: {
      code: await generateItemCode(name),
      minStock: minStock === '' || minStock == null ? null : Number(minStock),
      name,
      rate: rate === '' || rate === null || rate === undefined ? null : Number(rate),
      quantity: quantity === '' || quantity === null || quantity === undefined ? null : Number(quantity),
      unit: unit || null,
      specification: specification ? String(specification).trim() || null : null,
      remark: remark ? String(remark).trim() || null : null,
      orgNodeId: orgNodeId || null,
      order: count,
    },
    include: { orgNode: { select: { id: true, name: true } } },
  });
  return NextResponse.json(row, { status: 201 });
}
