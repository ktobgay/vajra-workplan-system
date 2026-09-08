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
  const projectId = searchParams.get('projectId');

  const where: any = {};
  if (activeOnly) where.active = true;
  if (projectId) where.projectId = projectId;

  const rows = await prisma.topic.findMany({ where, orderBy: { order: 'asc' } });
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
      { error: 'Only Admin or the Project Coordinator, Project Engineer, or HR & Admin Head can manage Topics.' },
      { status: 403 }
    );
  }

  const { projectId, name } = await req.json();
  if (!projectId || !name || !name.trim()) {
    return NextResponse.json({ error: 'projectId and name are required' }, { status: 400 });
  }

  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 });

  const count = await prisma.topic.count({ where: { projectId } });
  const row = await prisma.topic.create({ data: { projectId, name: name.trim(), order: count } });
  return NextResponse.json(row, { status: 201 });
}
