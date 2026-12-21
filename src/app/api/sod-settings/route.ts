import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const settings = await prisma.sodRotationSettings.findUnique({ where: { id: 1 } });
  return NextResponse.json(settings);
}

export async function PATCH(req: Request) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session || (!(await can(session?.user as any, 'orgEdit', isAdminOrDirectorRole(role))))) {
    return NextResponse.json({ error: 'Only Admin or Director can set the SOD rotation anchor date' }, { status: 403 });
  }

  const { anchorMonday, rotateEvery } = await req.json();
  if (!anchorMonday) return NextResponse.json({ error: 'anchorMonday is required' }, { status: 400 });
  const every = rotateEvery === 'MONTHLY' ? 'MONTHLY' : 'WEEKLY';

  const settings = await prisma.sodRotationSettings.upsert({
    where: { id: 1 },
    update: { anchorMonday: new Date(anchorMonday), rotateEvery: every },
    create: { id: 1, anchorMonday: new Date(anchorMonday), rotateEvery: every },
  });
  return NextResponse.json(settings);
}
