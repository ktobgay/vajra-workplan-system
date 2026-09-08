import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStoreProcurementHead } from '@/lib/org';

/**
 * Section E (Capital Expenditure - Material) on the Daily Work Report —
 * freeform location/amount/material-returned/remarks, one day at a time.
 * Write access: Admin/Director or the Store & Procurement Section head —
 * the same team that owns Tools & Equipment company-wide.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const isAllowed = await isStoreProcurementHead({ id: userId, systemRole: role });
  if (!isAllowed) {
    return NextResponse.json(
      { error: 'Only Admin/Director or the Store & Procurement Section head can enter Capital Expenditure - Material.' },
      { status: 403 }
    );
  }

  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (dist.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Roster is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
  }

  const { location, amount, materialReturned, remarks } = await req.json();
  if (!location || !location.trim()) return NextResponse.json({ error: 'location is required' }, { status: 400 });
  if (amount === undefined || amount === null || amount === '' || isNaN(Number(amount))) {
    return NextResponse.json({ error: 'amount is required' }, { status: 400 });
  }

  const count = await prisma.capitalExpenditureMaterial.count({ where: { workDistributionId: params.id } });
  const row = await prisma.capitalExpenditureMaterial.create({
    data: {
      workDistributionId: params.id,
      location: location.trim(),
      amount: Number(amount),
      materialReturned: materialReturned === undefined || materialReturned === null || materialReturned === '' ? 0 : Number(materialReturned),
      remarks: remarks && remarks.trim() ? remarks.trim() : null,
      createdByUserId: userId,
      order: count,
    },
    include: { createdBy: { select: { id: true, name: true } } },
  });
  return NextResponse.json(row, { status: 201 });
}
