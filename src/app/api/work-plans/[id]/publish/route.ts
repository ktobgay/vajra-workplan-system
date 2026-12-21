import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSodOfPlan } from '@/lib/sod';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  const userId = (session?.user as any)?.id;
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const plan = await prisma.workPlan.findUnique({ where: { id: params.id } });
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const allowed = (await can(session?.user as any, 'workPlanManage', isAdminOrDirectorRole(role))) || (await isSodOfPlan(params.id, userId));
  if (!allowed) {
    return NextResponse.json({ error: 'Only the assigned SOD, Director, or Admin can publish this plan.' }, { status: 403 });
  }

  const { status } = await req.json(); // 'PUBLISHED' or 'DRAFT' (Admin/Director can reopen)
  if (status === 'DRAFT' && !(await can(session?.user as any, 'workPlanManage', isAdminOrDirectorRole(role)))) {
    return NextResponse.json({ error: 'Only Admin or Director can reopen a published plan.' }, { status: 403 });
  }

  const updated = await prisma.workPlan.update({
    where: { id: params.id },
    data: { status: status === 'DRAFT' ? 'DRAFT' : 'PUBLISHED' },
  });
  return NextResponse.json(updated);
}
