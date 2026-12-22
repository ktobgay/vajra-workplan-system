import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canManageWeeklyPlans, parseDay, weeklyHeadNodeIds, weeklyItemInclude } from '@/lib/weeklyPlan';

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
  if (!plan || (!manage && plan.status !== 'PUBLISHED')) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const myNodeIds = await weeklyHeadNodeIds(user.id);
  const isAdminOrDirector = user.systemRole === 'ADMIN' || user.systemRole === 'DIRECTOR';
  // Admin/Director (and managers) see the whole plan; a head sees the items given to their sections/units.
  const items =
    manage || isAdminOrDirector
      ? plan.items
      : plan.items.filter((i) => (i.sectionId && myNodeIds.includes(i.sectionId)) || (i.cellId && myNodeIds.includes(i.cellId)));
  const nodes = await prisma.orgNode.findMany({ orderBy: { order: 'asc' }, select: { id: true, name: true, type: true, parentId: true } });

  return NextResponse.json({ ...plan, items, canManage: manage, myNodeIds, nodes });
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await canManageWeeklyPlans(sessionUser(session)))) return NextResponse.json({ error: 'Only the Project Coordinator side can change the plan.' }, { status: 403 });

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
  const current = await prisma.weeklyPlan.findUnique({ where: { id: params.id } });
  if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if ((data.weekEnd ?? current.weekEnd) < (data.weekStart ?? current.weekStart)) {
    return NextResponse.json({ error: 'The last day is before the first day.' }, { status: 400 });
  }
  const plan = await prisma.weeklyPlan.update({ where: { id: params.id }, data });
  return NextResponse.json(plan);
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await canManageWeeklyPlans(sessionUser(session)))) return NextResponse.json({ error: 'Only the Project Coordinator side can delete a plan.' }, { status: 403 });
  await prisma.weeklyPlan.delete({ where: { id: params.id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
