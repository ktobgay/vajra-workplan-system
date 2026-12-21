import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { fuelAmount, INVENTORY_ITEMS, isFuelItem } from '@/lib/inventoryItems';
import { can, isAdminOrDirectorRole } from '@/lib/access';

/**
 * Section D (Inventory Expense) on the Daily Work Report — the row labels
 * are fixed (see src/lib/inventoryItems.ts); this
 * upserts one label on one day: Head Count / Amount for Mess expenditure
 * (its Rate is computed, never stored), Litres / Rate for Petrol and Diesel
 * (Amount = Litres × Rate, stored). Admin only — not Director, unlike
 * most write paths in this app.
 */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  if (!(await can(session.user as any, 'inventoryExpense', role === 'ADMIN'))) {
    return NextResponse.json({ error: 'Only Admin can enter Inventory Expense.' }, { status: 403 });
  }

  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (dist.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Roster is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
  }

  const { itemLabel, headCount, amount, litres, rate } = await req.json();
  if (!itemLabel || !INVENTORY_ITEMS.includes(itemLabel)) return NextResponse.json({ error: 'Unknown item.' }, { status: 400 });

  const num = (v: unknown) => (v === '' || v === null ? null : Number(v));
  for (const v of [headCount, amount, litres, rate]) {
    if (v !== undefined && v !== '' && v !== null && !(Number(v) >= 0)) return NextResponse.json({ error: 'Enter a number of 0 or more.' }, { status: 400 });
  }
  const data: Record<string, any> = { updatedByUserId: (session.user as any).id };
  if (isFuelItem(itemLabel)) {
    const cur = await prisma.inventoryExpenseEntry.findUnique({
      where: { workDistributionId_itemLabel: { workDistributionId: params.id, itemLabel } },
      select: { litres: true, rate: true },
    });
    if (litres !== undefined) data.litres = num(litres);
    if (rate !== undefined) data.rate = num(rate);
    data.amount = fuelAmount(data.litres !== undefined ? data.litres : cur?.litres, data.rate !== undefined ? data.rate : cur?.rate);
  } else {
    if (headCount !== undefined) data.headCount = headCount === '' || headCount === null ? null : Math.round(Number(headCount));
    if (amount !== undefined) data.amount = num(amount);
  }

  const row = await prisma.inventoryExpenseEntry.upsert({
    where: { workDistributionId_itemLabel: { workDistributionId: params.id, itemLabel } },
    update: data,
    create: { workDistributionId: params.id, itemLabel, ...data },
  });
  return NextResponse.json(row);
}
