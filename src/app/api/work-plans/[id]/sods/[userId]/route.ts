import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function DELETE(req: Request, { params }: { params: { id: string; userId: string } }) {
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

  await prisma.workPlanSod.deleteMany({ where: { workPlanId: params.id, userId: params.userId } });
  return NextResponse.json({ ok: true });
}
