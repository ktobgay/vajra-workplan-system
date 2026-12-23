import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canEditPlan, canManageWeeklyPlans, parseDay, weeklyHeadNodeIds, weeklyItemInclude } from '@/lib/weeklyPlan';

function sessionUser(session: any) {
  return { id: session.user.id as string, systemRole: session.user.role as string };
}

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = sessionUser(session);
  const manage = await canManageWeeklyPlans(user);

  const plan = await prisma.weeklyPlan.findUnique({
    where: { id: params.id },
    include: { items: { orderBy: { order: 'asc' }, include: weeklyItemInclude } },
  });
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const canEdit = await canEditPlan(user, plan);
  if (!manage && !canEdit && plan.status !== 'PUBLISHED') return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const myNodeIds = await weeklyHeadNodeIds(user.id);
  const isAdminOrDirector = user.systemRole === 'ADMIN' || user.systemRole === 'DIRECTOR';
  // The planner, managers and Admin/Director see the whole plan; a head sees the items given to their sections/units.
  const seesAll = manage || isAdminOrDirector || canEdit;
  const items = seesAll ? plan.items : plan.items.filter((i) => (i.sectionId && myNodeIds.includes(i.sectionId)) || (i.cellId && myNodeIds.includes(i.cellId)));
  const nodes = await prisma.orgNode.findMany({ orderBy: { order: 'asc' }, select: { id: true, name: true, type: true, parentId: true } });

  // On a PC plan, the PC side also sees what each section head planned for the same week.
  const sectionPlans =
    !plan.ownerNodeId && (manage || isAdminOrDirector)
      ? await prisma.weeklyPlan.findMany({
          where: { ownerNodeId: { not: null }, weekStart: { lte: plan.weekEnd }, weekEnd: { gte: plan.weekStart } },
          orderBy: { weekStart: 'asc' },
          include: { items: { orderBy: { order: 'asc' }, include: weeklyItemInclude } },
        })
      : [];

  return NextResponse.json({ ...plan, items, canManage: manage, canEdit, myNodeIds, nodes, sectionPlans });
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const current = await prisma.weeklyPlan.findUnique({ where: { id: params.id } });
  if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!(await canEditPlan(sessionUser(session), current))) return NextResponse.json({ error: 'Only whoever made this plan can change it.' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const data: Record<string, any> = {};
  if (body.title !== undefined) data.title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : null;
  if (body.weekStart !== undefined) {
    const d = parseDay(body.weekStart);
    if (!d) return NextResponse.json({ error: 'Bad first day.' }, { status: 400 });
    data.weekStart = d;
  }
  if (body.weekEnd !== undefined) {
    const d = parseDay(body.weekEnd);
    if (!d) return NextResponse.json({ error: 'Bad last day.' }, { status: 400 });
    data.weekEnd = d;
  }
  if (body.status !== undefined) {
    if (body.status !== 'DRAFT' && body.status !== 'PUBLISHED') return NextResponse.json({ error: 'Bad status.' }, { status: 400 });
    data.status = body.status;
  }
  if ((data.weekEnd ?? current.weekEnd) < (data.weekStart ?? current.weekStart)) {
    return NextResponse.json({ error: 'The last day is before the first day.' }, { status: 400 });
  }
  const plan = await prisma.weeklyPlan.update({ where: { id: params.id }, data });
  return NextResponse.json(plan);
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const current = await prisma.weeklyPlan.findUnique({ where: { id: params.id } });
  if (!current) return NextResponse.json({ ok: true });
  if (!(await canEditPlan(sessionUser(session), current))) return NextResponse.json({ error: 'Only whoever made this plan can delete it.' }, { status: 403 });
  await prisma.weeklyPlan.delete({ where: { id: params.id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
