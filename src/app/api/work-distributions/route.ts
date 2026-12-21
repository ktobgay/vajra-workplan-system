import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rows = await prisma.workDistribution.findMany({
    orderBy: { distributionDate: 'desc' },
    include: { compiledBy: { select: { id: true, name: true, designation: true } }, _count: { select: { groups: true } } },
  });
  return NextResponse.json(rows);
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session || (!(await can(session?.user as any, 'workDistributionManage', isAdminOrDirectorRole(role))))) {
    return NextResponse.json({ error: 'Only Admin or Director can open a new Work Distribution.' }, { status: 403 });
  }

  const body = await req.json();
  const { projectName, distributionDate, compiledByUserId } = body;
  if (!distributionDate) return NextResponse.json({ error: 'distributionDate is required' }, { status: 400 });

  const row = await prisma.workDistribution.create({
    data: {
      projectName: projectName || 'VCSC-2',
      distributionDate: new Date(distributionDate),
      compiledByUserId: compiledByUserId || null,
    },
  });
  return NextResponse.json(row, { status: 201 });
}
