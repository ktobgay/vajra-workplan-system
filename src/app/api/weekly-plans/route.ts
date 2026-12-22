import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canManageWeeklyPlans, parseDay, weeklyHeadNodeIds } from '@/lib/weeklyPlan';

function sessionUser(session: any) {
  return { id: session.user.id as string, systemRole: session.user.role as string };
}

// Managers (Project Coordinator side) see every plan, drafts too; everyone
// else sees the plans that were sent to the sections.
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = sessionUser(session);
  const manage = await canManageWeeklyPlans(user);
  const myNodeIds = manage ? [] : await weeklyHeadNodeIds(user.id);

  const plans = await prisma.weeklyPlan.findMany({
    where: manage ? {} : { status: 'PUBLISHED' },
    orderBy: { weekStart: 'desc' },
    include: { items: { select: { status: true, sectionId: true, cellId: true } } },
  });
  return NextResponse.json({
    canManage: manage,
    plans: plans.map(({ items, ...p }) => {
      const mine = manage ? items : items.filter((i) => (i.sectionId && myNodeIds.includes(i.sectionId)) || (i.cellId && myNodeIds.includes(i.cellId)));
      return {
        ...p,
        itemCount: items.length,
        myItemCount: mine.length,
        completed: items.filter((i) => i.status === 'COMPLETED').length,
      };
    }),
  });
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = sessionUser(session);
  if (!(await canManageWeeklyPlans(user))) {
    return NextResponse.json({ error: 'Only Admin, Director, or the Project Coordinator / Project Engineer heads can make a weekly plan.' }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const weekStart = parseDay(body.weekStart);
  if (!weekStart) return NextResponse.json({ error: 'Pick the first day of the week.' }, { status: 400 });
  const weekEnd = parseDay(body.weekEnd) ?? new Date(weekStart.getTime() + 6 * 86400000);
  if (weekEnd < weekStart) return NextResponse.json({ error: 'The last day is before the first day.' }, { status: 400 });

  const plan = await prisma.weeklyPlan.create({
    data: {
      weekStart,
      weekEnd,
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : null,
      createdByUserId: user.id,
    },
  });

  // Optionally bring over last plan's unfinished items (not completed or cancelled).
  if (typeof body.carryFromId === 'string' && body.carryFromId) {
    const from = await prisma.weeklyPlanItem.findMany({
      where: { weeklyPlanId: body.carryFromId, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
      orderBy: { order: 'asc' },
    });
    for (const [i, it] of from.entries()) {
      await prisma.weeklyPlanItem.create({
        data: {
          weeklyPlanId: plan.id,
          order: i,
          projectId: it.projectId,
          topicId: it.topicId,
          workName: it.workName,
          code: it.code,
          description: it.description,
          quantity: it.quantity,
          unit: it.unit,
          rate: it.rate,
          sectionId: it.sectionId,
          cellId: it.cellId,
          plannedWorkers: it.plannedWorkers,
          startDate: it.startDate,
          endDate: it.endDate,
          remarks: it.remarks,
          status: it.status,
          sectionRemarks: it.sectionRemarks,
          addedBySection: it.addedBySection,
          createdByUserId: it.createdByUserId,
        },
      });
    }
  }
  return NextResponse.json(plan, { status: 201 });
}
