import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await can(session.user as any, 'users', (session.user as any).role === 'ADMIN'))) return NextResponse.json({ error: 'Only Admin can manage PIU roles.' }, { status: 403 });

  const { label } = await req.json();
  const name = typeof label === 'string' ? label.trim() : '';
  if (!name) return NextResponse.json({ error: 'A role name is required.' }, { status: 400 });
  try {
    const row = await prisma.customPiuRole.update({ where: { id: params.id }, data: { label: name } });
    return NextResponse.json(row);
  } catch {
    return NextResponse.json({ error: 'Could not rename — that name may already exist.' }, { status: 409 });
  }
}

/** Users tagged with this role are simply untagged (onDelete: SetNull). */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await can(session.user as any, 'users', (session.user as any).role === 'ADMIN'))) return NextResponse.json({ error: 'Only Admin can manage PIU roles.' }, { status: 403 });

  await prisma.customPiuRole.delete({ where: { id: params.id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
