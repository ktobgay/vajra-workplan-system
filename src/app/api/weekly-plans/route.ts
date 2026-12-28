import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canManageWeeklyPlans, headedSectionIds, outsidePlan, parseDay, weeklyHeadNodeIds, weeklyItemInclude } from '@/lib/weeklyPlan';

function sessionUser(session: any) {
  return { id: session.user.id as string, systemRole: session.user.role as string };
}

function countBySection(items: { sectionId: string | null; status: string }[]) {
  const out: Record<string, { items: number; completed: number }> = {};
  for (const i of items) {
    if (!i.sectionId) continue;
    const c = (out[i.sectionId] ??= { items: 0, completed: 0 });
    c.items++;
    if (i.status === 'COMPLETED') c.completed++;
  }
  return out;
}

function countByStatus(items: { status: string }[]) {
  const out: Record<string, number> = {};
  for (const i of items) out[i.status] = (out[i.status] ?? 0) + 1;
  return out;
}

// Managers (Project Coordinator side) see every plan, the sections' plans
// too. A section head sees their own section's plans (drafts too) and the
// sent plans that give work to their sections.
// ?status=COMPLETED (or ALL) gives the work items behind that dashboard number instead.
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = sessionUser(session);
  const manage = await canManageWeeklyPlans(user);
  const myNodeIds = await weeklyHeadNodeIds(user.id);
  const mySections = await headedSectionIds(user.id);

  const plans = await prisma.weeklyPlan.findMany({
    where: manage ? {} : { OR: [{ status: 'PUBLISHED' }, { ownerNodeId: { in: mySections } }] },
    orderBy: { weekStart: 'desc' },
    include: { items: { select: { id: true, status: true, sectionId: true, cellId: true, code: true, description: true } } },
  });
  const nodes = await prisma.orgNode.findMany({ orderBy: { order: 'asc' }, select: { id: true, name: true, type: true } });
  const nameOf = (id: string | null) => (id ? nodes.find((n) => n.id === id)?.name ?? 'A section' : null);

  // Dashboard: every item for the PC side; a head's own plans and the work given to them.
  // An unfinished item copied into a later week counts once in the totals, with its latest status.
  const counted: { id: string; status: string }[] = [];
  const seen = new Set<string>();
  const givenIn = new Set<string | null>(); // sections where this head has been given work

  const rows = plans
    .map(({ items, ...p }) => {
      const mine = items.filter((i) => (i.sectionId && myNodeIds.includes(i.sectionId)) || (i.cellId && myNodeIds.includes(i.cellId)));
      mine.forEach((i) => givenIn.add(i.sectionId));
      const own = !!p.ownerNodeId && mySections.includes(p.ownerNodeId);
      const relevant = manage || own ? items : mine;
      const keyOf = (i: { code: string; description: string }) => JSON.stringify([p.ownerNodeId, i.code, i.description]);
      counted.push(...relevant.filter((i) => !seen.has(keyOf(i))));
      relevant.forEach((i) => seen.add(keyOf(i)));
      return {
        ...p,
        ownerName: nameOf(p.ownerNodeId),
        canEdit: own || (!p.ownerNodeId && manage),
        itemCount: items.length,
        // What the plan gives each section, for the section boxes and cards.
        bySection: countBySection(relevant),
        myItemCount: mine.length,
        byStatus: countByStatus(relevant),
        completed: items.filter((i) => i.status === 'COMPLETED').length,
        unfinished: items.filter((i) => i.status !== 'COMPLETED' && i.status !== 'CANCELLED').length,
      };
    })
    // Someone else's section plan only shows for a head it gives work to.
    .filter((p) => manage || p.canEdit || !p.ownerNodeId || p.myItemCount > 0);

  const status = new URL(req.url).searchParams.get('status');
  if (status) {
    const ids = counted.filter((i) => status === 'ALL' || i.status === status).map((i) => i.id);
    const items = await prisma.weeklyPlanItem.findMany({
      where: { id: { in: ids } },
      orderBy: [{ weeklyPlan: { weekStart: 'desc' } }, { order: 'asc' }],
      include: { ...weeklyItemInclude, weeklyPlan: { select: { weekStart: true, ownerNodeId: true } } },
    });
    return NextResponse.json({ items });
  }

  return NextResponse.json({
    canManage: manage,
    mySections: nodes.filter((n) => mySections.includes(n.id)),
    // PC side: every section. A head: the sections they head, and any where they have work this way (unit heads).
    sections: nodes.filter((n) => (manage ? n.type === 'SECTION' : mySections.includes(n.id) || givenIn.has(n.id))),
    totals: countByStatus(counted),
    plans: rows,
  });
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = sessionUser(session);
  const body = await req.json().catch(() => ({}));

  // ownerNodeId = a section the user heads (a section's own plan); none = the PC's plan.
  const ownerNodeId: string | null = typeof body.ownerNodeId === 'string' && body.ownerNodeId ? body.ownerNodeId : null;
  if (ownerNodeId) {
    if (!(await headedSectionIds(user.id)).includes(ownerNodeId)) return NextResponse.json({ error: 'You can only plan for a section you head.' }, { status: 403 });
  } else if (!(await canManageWeeklyPlans(user))) {
    return NextResponse.json({ error: 'Only the Project Coordinator side or a section head can make a weekly plan.' }, { status: 403 });
  }

  const weekStart = parseDay(body.weekStart);
  if (!weekStart) return NextResponse.json({ error: 'Pick the first day of the week.' }, { status: 400 });
  const weekEnd = parseDay(body.weekEnd) ?? new Date(weekStart.getTime() + 6 * 86400000);
  if (weekEnd < weekStart) return NextResponse.json({ error: 'The last day is before the first day.' }, { status: 400 });

  const same = await prisma.weeklyPlan.findFirst({ where: { ownerNodeId, weekStart: { gte: weekStart, lte: weekEnd } }, select: { id: true } });
  if (same) return NextResponse.json({ error: 'There is already a plan for this week.' }, { status: 409 });

  const plan = await prisma.weeklyPlan.create({
    data: {
      weekStart,
      weekEnd,
      ownerNodeId,
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : null,
      createdByUserId: user.id,
    },
  });

  // Optionally bring over unfinished items (not completed or cancelled) from an earlier plan of the same planner.
  if (typeof body.carryFromId === 'string' && body.carryFromId) {
    const source = await prisma.weeklyPlan.findUnique({ where: { id: body.carryFromId }, select: { ownerNodeId: true } });
    const from =
      source && source.ownerNodeId === ownerNodeId
        ? await prisma.weeklyPlanItem.findMany({
            where: { weeklyPlanId: body.carryFromId, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
            orderBy: { order: 'asc' },
          })
        : [];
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
          // Last week's dates don't carry into the new week.
          startDate: outsidePlan(it.startDate, plan) ? null : it.startDate,
          endDate: outsidePlan(it.endDate, plan) ? null : it.endDate,
          remarks: it.remarks,
          status: it.status,
          statusSetAt: it.statusSetAt,
          sectionRemarks: it.sectionRemarks,
          addedBySection: it.addedBySection,
          createdByUserId: it.createdByUserId,
        },
      });
    }
  }
  return NextResponse.json(plan, { status: 201 });
}
