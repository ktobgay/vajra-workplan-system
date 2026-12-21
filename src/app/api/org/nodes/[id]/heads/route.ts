import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session || (!(await can(session?.user as any, 'orgEdit', isAdminOrDirectorRole(role))))) {
    return NextResponse.json({ error: 'Only Admin or Director can assign heads' }, { status: 403 });
  }

  const { userId } = await req.json();
  if (!userId) return NextResponse.json({ error: 'userId is required' }, { status: 400 });

  const row = await prisma.orgNodeHead
    .create({
      data: { orgNodeId: params.id, userId },
      include: { user: { select: { id: true, name: true, designation: true } } },
    })
    .catch(() => null);

  if (!row) return NextResponse.json({ error: 'That user is already a head of this node.' }, { status: 409 });
  return NextResponse.json(row, { status: 201 });
}
