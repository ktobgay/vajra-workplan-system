import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canManageProjectsAndTopics } from '@/lib/org';

async function checkAccess(session: any) {
  const allowed = await canManageProjectsAndTopics({ id: session.user.id, systemRole: session.user.role });
  if (!allowed) {
    return {
      error: 'Only Admin or the Project Coordinator, Project Engineer, or HR & Admin Head can manage Topics.',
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

  const row = await prisma.topic.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await req.json();
  const data: Record<string, any> = {};
  if (body.name !== undefined && body.name.trim()) data.name = body.name.trim();
  if (body.active !== undefined) data.active = !!body.active;

  const updated = await prisma.topic.update({ where: { id: params.id }, data });
  return NextResponse.json(updated);
}

// Real hard delete, per explicit request (previously soft-deactivated only).
// A Topic may already be referenced by real Agenda 2 entries from several
// units (SectionEntry.topicId) — that FK is ON DELETE SET NULL (confirmed
// against the live DB before this change), so those entries survive and
// just lose their link to this Topic, falling back to their own (possibly
// empty) legacy `topic` text field, rather than being deleted themselves.
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  const row = await prisma.topic.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  await prisma.topic.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
