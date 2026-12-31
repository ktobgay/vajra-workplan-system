import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canManageProjectsAndTopics } from '@/lib/org';

async function checkAccess(session: any) {
  const allowed = await canManageProjectsAndTopics({ id: session.user.id, systemRole: session.user.role });
  if (!allowed) {
    return {
      error: 'Only Admin or the Project Coordinator, Project Engineer, or HR & Admin Head can manage Projects.',
      status: 403,
    } as const;
  }
  return { ok: true } as const;
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  const row = await prisma.project.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await req.json();
  const data: Record<string, any> = {};
  if (body.name !== undefined && body.name.trim()) data.name = body.name.trim();
  if (body.active !== undefined) data.active = !!body.active;

  const updated = await prisma.project.update({ where: { id: params.id }, data });
  return NextResponse.json(updated);
}

// Real hard delete, per explicit request (previously soft-deactivated only).
// Cascades to every Topic under this Project (Topic.project has
// onDelete: Cascade); each of those Topic deletions in turn sets
// SectionEntry.topicId to null on any real Agenda 2 entries that referenced
// it (that FK is ON DELETE SET NULL, confirmed against the live DB before
// this change) — the entries themselves are never deleted, only their link
// to this Topic, so they fall back to their own (possibly empty) legacy
// `topic` text field.
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  const row = await prisma.project.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (await prisma.boqItem.count({ where: { projectId: params.id } })) {
    return NextResponse.json({ error: 'This project has a BOQ. Delete its BOQ items first, or deactivate the project.' }, { status: 409 });
  }
  await prisma.project.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
