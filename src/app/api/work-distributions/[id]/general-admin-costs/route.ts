import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isConstructionSafetySupervisionHead } from '@/lib/org';

/**
 * Section C (General & Administrative Costs) on the Daily Work Report —
 * freeform description/amount/remarks, one day at a time. Write access is
 * intentionally narrow: Admin/Director, or the resolved head of the
 * "Construction & Safety Supervision" unit — see isConstructionSafetySupervisionHead.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const isAllowed = await isConstructionSafetySupervisionHead({ id: userId, systemRole: role });
  if (!isAllowed) {
    return NextResponse.json(
      { error: 'Only Admin/Director or the Construction & Safety Supervision head can enter General & Administrative Costs.' },
      { status: 403 }
    );
  }

  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (dist.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Roster is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
  }

  const { description, amount, remarks } = await req.json();
  if (!description || !description.trim()) return NextResponse.json({ error: 'description is required' }, { status: 400 });
  if (amount === undefined || amount === null || amount === '' || isNaN(Number(amount))) {
    return NextResponse.json({ error: 'amount is required' }, { status: 400 });
  }

  const count = await prisma.generalAdminCost.count({ where: { workDistributionId: params.id } });
  const row = await prisma.generalAdminCost.create({
    data: {
      workDistributionId: params.id,
      description: description.trim(),
      amount: Number(amount),
      remarks: remarks && remarks.trim() ? remarks.trim() : null,
      createdByUserId: userId,
      order: count,
    },
    include: { createdBy: { select: { id: true, name: true } } },
  });
  return NextResponse.json(row, { status: 201 });
}
