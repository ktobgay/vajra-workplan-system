import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStoreProcurementHeadStrict } from '@/lib/org';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const allowed = await isStoreProcurementHeadStrict({ id: userId, systemRole: role });
  if (!allowed) {
    return NextResponse.json(
      { error: 'Only the Store & Procurement Section head (or Director) can view tool checkouts — not Admin.' },
      { status: 403 }
    );
  }

  const rows = await prisma.workDistributionGroupTool.findMany({
    include: {
      tool: true,
      group: {
        select: {
          id: true,
          orgNode: { select: { id: true, name: true } },
          workDistribution: { select: { id: true, distributionDate: true } },
        },
      },
    },
    orderBy: { group: { workDistribution: { distributionDate: 'desc' } } },
  });

  return NextResponse.json(rows);
}
