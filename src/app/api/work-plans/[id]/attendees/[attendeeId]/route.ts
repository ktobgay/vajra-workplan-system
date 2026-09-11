import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSodOfPlan } from '@/lib/sod';

const VALID_STATUSES = ['PRESENT', 'ABSENT', 'LEAVE', 'LATE_PRESENT'];

/** Mark an attendee's status for the day (and an optional remark) — this is
 * the actual attendance-taking action, not a destructive edit, so it's kept
 * separate from DELETE below (which stays for removing a genuine mistake). */
export async function PATCH(req: Request, { params }: { params: { id: string; attendeeId: string } }) {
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

  const { status, remark } = await req.json();
  if (status !== undefined && !VALID_STATUSES.includes(status)) {
    return NextResponse.json({ error: 'Invalid status.' }, { status: 400 });
  }

  const attendee = await prisma.attendee.update({
    where: { id: params.attendeeId },
    data: {
      ...(status !== undefined ? { status, remark: status === 'PRESENT' ? null : (remark ?? '').trim() || null } : {}),
      ...(status === undefined && remark !== undefined ? { remark: (remark ?? '').trim() || null } : {}),
    },
  });
  return NextResponse.json(attendee);
}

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
