import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getAncestorIds } from '@/lib/org';
import { parseDay } from '@/lib/weeklyPlan';

// Weekly items a unit can pick into its daily Work Plan on `date`: items of a
// sent plan given to this unit (as section or cell) or to a section above it
// with no cell chosen yet, running that day, not completed or cancelled.
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const orgNodeId = sp.get('orgNodeId') || '';
  const day = parseDay(sp.get('date') || '');
  if (!orgNodeId || !day) return NextResponse.json([]);

  const ancestors = await getAncestorIds(orgNodeId);
  const items = await prisma.weeklyPlanItem.findMany({
    where: {
      weeklyPlan: { status: 'PUBLISHED' },
      status: { notIn: ['COMPLETED', 'CANCELLED'] },
      OR: [{ cellId: orgNodeId }, { sectionId: orgNodeId }, { sectionId: { in: ancestors }, cellId: null }],
      AND: [{ OR: [{ startDate: null }, { startDate: { lte: day } }] }, { OR: [{ endDate: null }, { endDate: { gte: day } }] }],
    },
    orderBy: [{ weeklyPlan: { weekStart: 'desc' } }, { order: 'asc' }],
    select: {
      id: true,
      code: true,
      description: true,
      quantity: true,
      unit: true,
      plannedWorkers: true,
      startDate: true,
      endDate: true,
      topicId: true,
      projectId: true,
      workName: true,
      project: { select: { name: true } },
      topic: { select: { name: true } },
    },
  });
  return NextResponse.json(items);
}
