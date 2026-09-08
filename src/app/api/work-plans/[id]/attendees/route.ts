import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSodOfPlan } from '@/lib/sod';

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const plan = await prisma.workPlan.findUnique({ where: { id: params.id } });
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (plan.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Plan is published and locked.' }, { status: 423 });
  }

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  if (role !== 'ADMIN' && role !== 'DIRECTOR' && !(await isSodOfPlan(params.id, userId))) {
    return NextResponse.json(
      { error: 'Only the Supervisor on Duty (SOD) assigned to this meeting can fill attendees.' },
      { status: 403 }
    );
  }

  const { name, designation, userId: linkedUserId } = await req.json();
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });

  const count = await prisma.attendee.count({ where: { workPlanId: params.id } });
  const attendee = await prisma.attendee.create({
    data: { workPlanId: params.id, name, designation, userId: linkedUserId || null, order: count },
  });
  return NextResponse.json(attendee, { status: 201 });
}
