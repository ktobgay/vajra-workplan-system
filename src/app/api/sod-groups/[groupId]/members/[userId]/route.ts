import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function DELETE(req: Request, { params }: { params: { groupId: string; userId: string } }) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session || (role !== 'ADMIN' && role !== 'DIRECTOR')) {
    return NextResponse.json({ error: 'Only Admin or Director can manage the SOD rotation' }, { status: 403 });
  }

  await prisma.sodGroupMember.deleteMany({ where: { sodGroupId: params.groupId, userId: params.userId } });
  return NextResponse.json({ ok: true });
}
