import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function POST(req: Request, { params }: { params: { groupId: string } }) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session || (!(await can(session?.user as any, 'orgEdit', isAdminOrDirectorRole(role))))) {
    return NextResponse.json({ error: 'Only Admin or Director can manage the SOD rotation' }, { status: 403 });
  }

  const { userId } = await req.json();
  if (!userId) return NextResponse.json({ error: 'userId is required' }, { status: 400 });

  const row = await prisma.sodGroupMember
    .create({
      data: { sodGroupId: params.groupId, userId },
      include: { user: { select: { id: true, name: true, designation: true } } },
    })
    .catch(() => null);

  if (!row) return NextResponse.json({ error: 'That person is already in this slot.' }, { status: 409 });
  return NextResponse.json(row, { status: 201 });
}
