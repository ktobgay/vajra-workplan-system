import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const plan = await prisma.workPlan.findUnique({ where: { id: params.id } });
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (plan.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Plan is published and locked.' }, { status: 423 });
  }

  // Attendees are Admin/Director-only, same as Meeting Info — no SOD
  // exception (Attendees isn't visible to a non-admin/director at all).
  const role = (session.user as any).role;
  if (!(await can(session?.user as any, 'workPlanManage', isAdminOrDirectorRole(role)))) {
    return NextResponse.json({ error: 'Only Admin or Director can edit attendees.' }, { status: 403 });
  }

  const { name, designation, userId: linkedUserId, workerId } = await req.json();
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });
  if (workerId && !(await prisma.worker.count({ where: { id: String(workerId) } }))) {
    return NextResponse.json({ error: 'That worker is no longer in Master Data.' }, { status: 404 });
  }

  const count = await prisma.attendee.count({ where: { workPlanId: params.id } });
  const attendee = await prisma.attendee.create({
    data: { workPlanId: params.id, name, designation, userId: linkedUserId || null, workerId: linkedUserId ? null : workerId || null, order: count },
  });
  return NextResponse.json(attendee, { status: 201 });
}
