import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

/**
 * Section D (Inventory Expense) on the Daily Work Report — the row labels
 * are fixed (see INVENTORY_ITEMS in pdf-template-daily-report.ts); this
 * upserts Head Count / Amount for one label on one day. Rate is computed
 * (Amount / Head Count), never stored. Admin only — not Director, unlike
 * most write paths in this app.
 */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  if (role !== 'ADMIN') {
    return NextResponse.json({ error: 'Only Admin can enter Inventory Expense.' }, { status: 403 });
  }

  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (dist.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Roster is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
  }

  const { itemLabel, headCount, amount } = await req.json();
  if (!itemLabel) return NextResponse.json({ error: 'itemLabel is required' }, { status: 400 });

  const data: Record<string, any> = { updatedByUserId: (session.user as any).id };
  if (headCount !== undefined) data.headCount = headCount === '' || headCount === null ? null : Number(headCount);
  if (amount !== undefined) data.amount = amount === '' || amount === null ? null : Number(amount);

  const row = await prisma.inventoryExpenseEntry.upsert({
    where: { workDistributionId_itemLabel: { workDistributionId: params.id, itemLabel } },
    update: data,
    create: { workDistributionId: params.id, itemLabel, ...data },
  });
  return NextResponse.json(row);
}
