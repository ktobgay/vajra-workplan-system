import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session || (!(await can(session?.user as any, 'workPlanManage', isAdminOrDirectorRole(role))))) {
    return NextResponse.json({ error: 'Only Admin or Director can add/remove SODs.' }, { status: 403 });
  }

  const plan = await prisma.workPlan.findUnique({ where: { id: params.id } });
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (plan.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Plan is published and locked.' }, { status: 423 });
  }

  const { userId } = await req.json();
  if (!userId) return NextResponse.json({ error: 'userId is required' }, { status: 400 });

  const row = await prisma.workPlanSod
    .create({
      data: { workPlanId: params.id, userId },
      include: { user: { select: { id: true, name: true, designation: true } } },
    })
    .catch(() => null);

  if (!row) return NextResponse.json({ error: 'That person is already an SOD for this plan.' }, { status: 409 });
  return NextResponse.json(row, { status: 201 });
}
