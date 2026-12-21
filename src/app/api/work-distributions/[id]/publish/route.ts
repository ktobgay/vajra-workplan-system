import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  const userId = (session?.user as any)?.id;
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const allowed = (await can(session?.user as any, 'workDistributionManage', isAdminOrDirectorRole(role))) || dist.compiledByUserId === userId;
  if (!allowed) {
    return NextResponse.json({ error: 'Only Admin, Director, or the assigned compiler can publish this roster.' }, { status: 403 });
  }

  const { status } = await req.json();
  if (status === 'DRAFT' && !(await can(session?.user as any, 'workDistributionManage', isAdminOrDirectorRole(role)))) {
    return NextResponse.json({ error: 'Only Admin or Director can reopen a published roster.' }, { status: 403 });
  }

  const updated = await prisma.workDistribution.update({
    where: { id: params.id },
    data: { status: status === 'DRAFT' ? 'DRAFT' : 'PUBLISHED' },
  });
  return NextResponse.json(updated);
}
