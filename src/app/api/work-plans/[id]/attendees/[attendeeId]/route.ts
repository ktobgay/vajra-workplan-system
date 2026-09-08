import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSodOfPlan } from '@/lib/sod';

export async function DELETE(req: Request, { params }: { params: { id: string; attendeeId: string } }) {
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
    return NextResponse.json({ error: 'Only an assigned SOD can edit attendees.' }, { status: 403 });
  }

  await prisma.attendee.delete({ where: { id: params.attendeeId } });
  return NextResponse.json({ ok: true });
}
