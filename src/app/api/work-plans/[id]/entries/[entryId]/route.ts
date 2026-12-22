import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode } from '@/lib/org';
import { flattenEntryItems, parseEntryItems } from '@/lib/entryItems';
import { isSodOfPlan } from '@/lib/sod';
import { can, isAdminOrDirectorRole } from '@/lib/access';

async function canEditEntry(
  session: any,
  entry: { section: string; orgNodeId: string | null; createdByUserId: string | null; workPlanId: string }
) {
  const role = session.user.role;
  const userId = session.user.id;
  if (await can(session?.user as any, 'workPlanManage', isAdminOrDirectorRole(role))) return true;
  if (entry.section === 'WORK_DISTRIBUTION' && entry.orgNodeId) {
    return canUserFillNode({ id: userId, systemRole: role }, entry.orgNodeId);
  }
  // Agenda 4's single shared TBM entry: the day's SOD looks after it.
  if (entry.section === 'ANNOUNCEMENT' && (await isSodOfPlan(entry.workPlanId, userId))) return true;
  // Open-floor sections: creator can edit their own entry.
  return entry.createdByUserId === userId;
}

export async function PATCH(req: Request, { params }: { params: { id: string; entryId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const plan = await prisma.workPlan.findUnique({ where: { id: params.id } });
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (plan.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Plan is published and locked.' }, { status: 423 });
  }

  const entry = await prisma.sectionEntry.findUnique({ where: { id: params.entryId } });
  if (!entry) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
  if (!(await canEditEntry(session, entry))) {
    return NextResponse.json({ error: 'You do not have permission to edit this entry.' }, { status: 403 });
  }

  const body = await req.json();
  const allowed = ['topic', 'discussionPoints', 'manpowerLines', 'actionResponsible'];
  const data: Record<string, any> = {};
  for (const key of allowed) if (body[key] !== undefined) data[key] = body[key];
  // Agenda 2 saves its work items wholesale; the entry-level lists are
  // rebuilt from them (see SectionEntry.discussionPoints).
  if (body.items !== undefined && entry.section === 'WORK_DISTRIBUTION') {
    const parsed = parseEntryItems(body.items);
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
    Object.assign(data, flattenEntryItems(parsed.items));
    // Items that already exist are updated in place, so their ids — and the
    // roster workers put on them — survive the edit; the rest are new.
    const existingIds = new Set(
      (await prisma.sectionEntryItem.findMany({ where: { entryId: entry.id }, select: { id: true } })).map((r) => r.id)
    );
    const kept = parsed.items.map((it, i) => ({ ...it, order: i })).filter((it) => it.id && existingIds.has(it.id));
    const keptIds = kept.map((it) => it.id!);
    data.items = {
      deleteMany: { id: { notIn: keptIds } },
      update: kept.map((it) => ({ where: { id: it.id! }, data: { order: it.order, text: it.text, manpowerLines: it.manpowerLines, weeklyItemId: it.weeklyItemId ?? null } })),
      create: parsed.items
        .map((it, i) => ({ it, i }))
        .filter(({ it }) => !(it.id && existingIds.has(it.id)))
        .map(({ it, i }) => ({ order: i, text: it.text, manpowerLines: it.manpowerLines, weeklyItemId: it.weeklyItemId ?? null })),
    };
  }
  // Only Agenda 2 (WORK_DISTRIBUTION) entries carry an orgNodeId — reassigning
  // it moves which unit/section this entry (and its manpower picker) belongs to.
  if (body.orgNodeId !== undefined && entry.section === 'WORK_DISTRIBUTION' && body.orgNodeId) {
    data.orgNodeId = body.orgNodeId;
  }
  // Re-picking the shared Topic/Section — same shared-Topic model as create.
  if (body.topicId !== undefined && entry.section === 'WORK_DISTRIBUTION') {
    if (body.topicId) {
      const topicRow = await prisma.topic.findUnique({ where: { id: body.topicId } });
      if (!topicRow || !topicRow.active) {
        return NextResponse.json({ error: 'That Topic/Section is not available.' }, { status: 400 });
      }
      data.topicId = body.topicId;
      data.topic = null;
    } else {
      data.topicId = null;
    }
  }

  // "Filled by" should always credit whoever most recently edited the entry,
  // not just whoever happened to create it — e.g. Admin opens the entry, the
  // real section head fills in the actual details, the head's name is what
  // should show. Re-attribute on every edit that actually changes something.
  if (Object.keys(data).length > 0) {
    data.createdByUserId = (session.user as any).id;
  }

  const updated = await prisma.sectionEntry.update({
    where: { id: params.entryId },
    data,
    include: {
      orgNode: true,
      createdBy: { select: { id: true, name: true, designation: true } },
      linkedTopic: { include: { project: true } },
      items: { orderBy: { order: 'asc' } },
    },
  });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string; entryId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const plan = await prisma.workPlan.findUnique({ where: { id: params.id } });
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (plan.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Plan is published and locked.' }, { status: 423 });
  }

  const entry = await prisma.sectionEntry.findUnique({ where: { id: params.entryId } });
  if (!entry) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
  if (!(await canEditEntry(session, entry))) {
    return NextResponse.json({ error: 'You do not have permission to delete this entry.' }, { status: 403 });
  }

  await prisma.sectionEntry.delete({ where: { id: params.entryId } });
  return NextResponse.json({ ok: true });
}
