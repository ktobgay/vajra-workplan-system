import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canEditPlan, codeSourceName, isUnitPlan, nextWeeklyCode, OUTSIDE_PLAN_ERROR, outsidePlan, unitPlanPlace, weeklyHeadNodeIds, weeklyItemInclude } from '@/lib/weeklyPlan';
import { buildItemData, PLAN_FIELDS, SECTION_FIELDS } from '@/lib/weeklyItemWrite';

async function load(session: any, params: { id: string; itemId: string }) {
  const user = { id: session.user.id as string, systemRole: session.user.role as string };
  const item = await prisma.weeklyPlanItem.findUnique({ where: { id: params.itemId }, include: { weeklyPlan: { select: { status: true, ownerNodeId: true, weekStart: true, weekEnd: true } } } });
  if (!item || item.weeklyPlanId !== params.id) return null;
  // "manage" here = may change every field: whoever made the plan.
  const manage = await canEditPlan(user, item.weeklyPlan);
  const mine = await weeklyHeadNodeIds(user.id);
  const headsSection = !!item.sectionId && mine.includes(item.sectionId);
  const headsCell = !!item.cellId && mine.includes(item.cellId);
  return { user, item, manage, mine, headsSection, headsCell };
}

// PC: every field. Section head: the cell, planned workers, status and
// remarks back to the PC (and all fields of items their section added).
// Unit head of the cell: planned workers, status and remarks.
export async function PATCH(req: Request, { params }: { params: { id: string; itemId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await load(session, params);
  if (!ctx) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const { item, manage, mine, headsSection, headsCell } = ctx;
  const sent = item.weeklyPlan.status === 'PUBLISHED';

  let keys: string[];
  if (manage) keys = [...PLAN_FIELDS, ...SECTION_FIELDS];
  else if (sent && headsSection && item.addedBySection) keys = [...PLAN_FIELDS, ...SECTION_FIELDS];
  else if (sent && headsSection) keys = [...SECTION_FIELDS];
  else if (sent && headsCell) keys = ['plannedWorkers', 'sectionRemarks', 'status'];
  else return NextResponse.json({ error: 'You can’t change this item.' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const owner = item.weeklyPlan.ownerNodeId;
  if (owner && (await isUnitPlan(owner))) {
    if (manage && (body.sectionId !== undefined || body.cellId !== undefined)) {
      const place = await unitPlanPlace(owner, body);
      if ('error' in place) return NextResponse.json({ error: place.error }, { status: 400 });
      Object.assign(body, place);
    }
    // Work a unit planned for itself stays with it; its section's head can't hand it to another unit.
    if (!manage && item.cellId === owner) keys = keys.filter((k) => k !== 'cellId');
  }
  if (!manage && body.sectionId !== undefined && keys.includes('sectionId') && !mine.includes(body.sectionId)) {
    return NextResponse.json({ error: 'Pick one of your own sections.' }, { status: 403 });
  }
  const sectionAfter = body.sectionId !== undefined && keys.includes('sectionId') ? (body.sectionId || null) : item.sectionId;
  const built = await buildItemData(body, keys, sectionAfter);
  if ('error' in built) return NextResponse.json({ error: built.error }, { status: 400 });
  const data = built.data;

  // Moving the item to another section drops a cell that isn't under it.
  if (data.sectionId !== undefined && data.sectionId !== item.sectionId && data.cellId === undefined && item.cellId) data.cellId = null;
  if (data.projectId === null && data.topicId === undefined) data.topicId = null;
  const start = data.startDate !== undefined ? data.startDate : item.startDate;
  const end = data.endDate !== undefined ? data.endDate : item.endDate;
  if (start && end && end < start) return NextResponse.json({ error: 'End date is before start date.' }, { status: 400 });
  // Only a changed date is checked, so older items with dates outside the week can still be edited.
  const moved = (now: Date | null | undefined, was: Date | null) => now !== undefined && now?.getTime() !== was?.getTime() && outsidePlan(now, item.weeklyPlan);
  if (moved(data.startDate, item.startDate) || moved(data.endDate, item.endDate)) return NextResponse.json({ error: OUTSIDE_PLAN_ERROR }, { status: 400 });

  // A cleared code, or a new project/site on an automatic code, gets a fresh code.
  const projectChanged = (data.projectId !== undefined && data.projectId !== item.projectId) || (data.topicId !== undefined && data.topicId !== item.topicId);
  if (data.code === '' || (projectChanged && data.code === undefined && (/^[A-Z0-9]+-\d{3,}$/.test(item.code) || item.code === 'NA'))) {
    const name = await codeSourceName(data.projectId !== undefined ? data.projectId : item.projectId, data.topicId !== undefined ? data.topicId : item.topicId);
    data.code = name ? await nextWeeklyCode(name) : 'NA';
  }

  const updated = await prisma.weeklyPlanItem.update({ where: { id: item.id }, data, include: weeklyItemInclude });
  return NextResponse.json(updated);
}

export async function DELETE(_req: Request, { params }: { params: { id: string; itemId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const ctx = await load(session, params);
  if (!ctx) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!ctx.manage && !(ctx.headsSection && ctx.item.addedBySection)) return NextResponse.json({ error: 'You can’t delete this item.' }, { status: 403 });
  await prisma.weeklyPlanItem.delete({ where: { id: ctx.item.id } });
  return NextResponse.json({ ok: true });
}
