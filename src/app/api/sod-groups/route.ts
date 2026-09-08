import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { ensureSodGroups } from '@/lib/sod';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  await ensureSodGroups();
  const groups = await prisma.sodGroup.findMany({
    orderBy: { order: 'asc' },
    include: { members: { include: { user: { select: { id: true, name: true, designation: true } } } } },
  });
  return NextResponse.json(groups);
}
