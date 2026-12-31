import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canEditPlan, codeSourceName, isUnitPlan, nextWeeklyCode, OUTSIDE_PLAN_ERROR, outsidePlan, unitPlanPlace, weeklyHeadNodeIds, weeklyItemInclude } from '@/lib/weeklyPlan';
import { buildItemData, PLAN_FIELDS, SECTION_FIELDS } from '@/lib/weeklyItemWrite';

// Whoever made the plan (the PC, or a section head for their section's plan)
// adds items. Section heads don't add to the PC's plan: their own work goes in
// their section's plan. A head can still add their section's items to another
// section's plan that was sent.
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = { id: (session.user as any).id as string, systemRole: (session.user as any).role as string };
  const plan = await prisma.weeklyPlan.findUnique({ where: { id: params.id } });
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const manage = await canEditPlan(user, plan);
  // Only the unit's head adds to a unit's plan: work for the unit itself, or for another unit or section it shares work with.
  const unitPlan = await isUnitPlan(plan.ownerNodeId);
  if (unitPlan && !manage) return NextResponse.json({ error: 'Only the unit’s own head adds items to this plan.' }, { status: 403 });
  if (unitPlan) {
    const place = await unitPlanPlace(plan.ownerNodeId!, body);
    if ('error' in place) return NextResponse.json({ error: place.error }, { status: 400 });
    Object.assign(body, place);
  }
  if (!manage) {
    if (!plan.ownerNodeId) return NextResponse.json({ error: 'Only the Project Coordinator side adds items to this plan. Put your own work in your section’s weekly plan.' }, { status: 403 });
    const mine = await weeklyHeadNodeIds(user.id);
    if (plan.status !== 'PUBLISHED' || mine.length === 0) return NextResponse.json({ error: 'Only the Project Coordinator side or a section head can add items.' }, { status: 403 });
    if (typeof body.sectionId !== 'string' || !mine.includes(body.sectionId)) return NextResponse.json({ error: 'Pick one of your own sections.' }, { status: 403 });
  }

  const built = await buildItemData(body, [...PLAN_FIELDS, ...SECTION_FIELDS], typeof body.sectionId === 'string' ? body.sectionId : null);
  if ('error' in built) return NextResponse.json({ error: built.error }, { status: 400 });
  const data = built.data;
  if (!data.description) return NextResponse.json({ error: 'Description of work is needed.' }, { status: 400 });
  if (manage && !data.projectId && !data.workName) return NextResponse.json({ error: 'Pick a project.' }, { status: 400 });
  if (data.startDate && data.endDate && data.endDate < data.startDate) return NextResponse.json({ error: 'End date is before start date.' }, { status: 400 });
  if (outsidePlan(data.startDate, plan) || outsidePlan(data.endDate, plan)) return NextResponse.json({ error: OUTSIDE_PLAN_ERROR }, { status: 400 });

  if (!data.code) {
    const name = await codeSourceName(data.projectId ?? null, data.topicId ?? null);
    data.code = name ? await nextWeeklyCode(name) : 'NA';
  }
  const count = await prisma.weeklyPlanItem.count({ where: { weeklyPlanId: plan.id } });
  const item = await prisma.weeklyPlanItem.create({
    data: {
      ...(data as any),
      weeklyPlanId: plan.id,
      order: count,
      addedBySection: !manage,
      createdByUserId: user.id,
    },
    include: weeklyItemInclude,
  });
  return NextResponse.json(item, { status: 201 });
}
