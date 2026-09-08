import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canManageProjectsAndTopics } from '@/lib/org';

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const activeOnly = searchParams.get('activeOnly') === '1';

  const where: any = {};
  if (activeOnly) where.active = true;

  const rows = await prisma.project.findMany({ where, orderBy: { order: 'asc' } });
  return NextResponse.json(rows);
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const allowed = await canManageProjectsAndTopics({ id: userId, systemRole: role });
  if (!allowed) {
    return NextResponse.json(
      { error: 'Only Admin or the Project Coordinator, Project Engineer, or HR & Admin Head can manage Projects.' },
      { status: 403 }
    );
  }

  const { name } = await req.json();
  if (!name || !name.trim()) return NextResponse.json({ error: 'name is required' }, { status: 400 });

  const count = await prisma.project.count();
  const row = await prisma.project.create({ data: { name: name.trim(), order: count } });
  return NextResponse.json(row, { status: 201 });
}
