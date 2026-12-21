import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

/** Admin-defined PIU roles beyond the 4 built-in PiuRole enum values. */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await can(session.user as any, 'users', (session.user as any).role === 'ADMIN'))) return NextResponse.json({ error: 'Only Admin can manage PIU roles.' }, { status: 403 });

  const rows = await prisma.customPiuRole.findMany({
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    include: { _count: { select: { users: true } } },
  });
  return NextResponse.json(rows);
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await can(session.user as any, 'users', (session.user as any).role === 'ADMIN'))) return NextResponse.json({ error: 'Only Admin can manage PIU roles.' }, { status: 403 });

  const { label } = await req.json();
  const name = typeof label === 'string' ? label.trim() : '';
  if (!name) return NextResponse.json({ error: 'A role name is required.' }, { status: 400 });

  const builtIn = ['director', 'engineer', 'engineers', 'admin/finance css & store', 'admin/finance css &store', 'driver/operator', 'drivers/operators', 'technicians', 'technician'];
  if (builtIn.includes(name.toLowerCase())) {
    return NextResponse.json({ error: 'That role already exists as a built-in PIU role.' }, { status: 409 });
  }

  const count = await prisma.customPiuRole.count();
  try {
    const row = await prisma.customPiuRole.create({ data: { label: name, order: count } });
    return NextResponse.json(row, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'A PIU role with that name already exists.' }, { status: 409 });
  }
}
