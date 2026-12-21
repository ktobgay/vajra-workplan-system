import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getAncestorIds } from '@/lib/org';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const activeOnly = searchParams.get('activeOnly') === '1';
  const orgNodeId = searchParams.get('orgNodeId');

  const where: any = {};
  if (activeOnly) where.active = true;
  // Scoped read: a unit's own manpower types (a type can now be scoped to
  // more than one org node), a type scoped to an ancestor of this node (a
  // Section/Division-level scope also covers all of its units, same as head
  // resolution elsewhere), plus anything left unscoped (shared
  // company-wide) — same "global + relevant node" rule already used for the
  // rest of Master Data. No orgNodeId param = unfiltered (Master Data admin
  // screen listing everything).
  if (orgNodeId) {
    const ancestorIds = await getAncestorIds(orgNodeId);
    where.OR = [{ orgNodes: { some: { id: { in: [orgNodeId, ...ancestorIds] } } } }, { orgNodes: { none: {} } }];
  }

  const rows = await prisma.manpowerType.findMany({
    where,
    include: { orgNodes: { select: { id: true, name: true } } },
    orderBy: { order: 'asc' },
  });
  return NextResponse.json(rows);
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { label, orgNodeIds } = await req.json();
  if (!label) return NextResponse.json({ error: 'label is required' }, { status: 400 });

  const role = (session.user as any).role;
  if (!(await can(session?.user as any, 'masterWorkers', isAdminOrDirectorRole(role)))) {
    return NextResponse.json({ error: 'Only Admin or Director can manage Master Data.' }, { status: 403 });
  }

  const count = await prisma.manpowerType.count();
  const row = await prisma.manpowerType.create({
    data: {
      label,
      order: count,
      orgNodes: Array.isArray(orgNodeIds) && orgNodeIds.length > 0 ? { connect: orgNodeIds.map((id: string) => ({ id })) } : undefined,
    },
    include: { orgNodes: { select: { id: true, name: true } } },
  });
  return NextResponse.json(row, { status: 201 });
}
