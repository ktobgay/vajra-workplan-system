import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode } from '@/lib/org';
import { isSodOfPlan } from '@/lib/sod';
import { flattenEntryItems, parseEntryItems, type EntryItemInput } from '@/lib/entryItems';
import { can, isAdminOrDirectorRole } from '@/lib/access';

/**
 * Who may add an entry to each fixed agenda section:
 *  - DRIVERS_OPERATORS (Agenda 1): the assigned SOD, Director, or Admin
 *  - WORK_DISTRIBUTION (Agenda 2): the resolved head of the given orgNodeId
 *    (unit head, or the covering section/division head if no unit head — see lib/org.ts)
 *  - OTHER_DISCUSSION (Agenda 3): any attendee/staff — open floor
 *  - ANNOUNCEMENT (Agenda 4): any attendee/staff — open floor
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const plan = await prisma.workPlan.findUnique({ where: { id: params.id } });
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (plan.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Plan is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
  }

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const body = await req.json();
  const { section, orgNodeId, topic, topicId, discussionPoints, manpowerLines, actionResponsible } = body;

  if (!section) return NextResponse.json({ error: 'section is required' }, { status: 400 });

  // Agenda 2 sends work items, each with its own manpower.
  let items: EntryItemInput[] | null = null;
  if (section === 'WORK_DISTRIBUTION' && body.items !== undefined) {
    const parsed = parseEntryItems(body.items);
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
    items = parsed.items;
  }

  if (section === 'DRIVERS_OPERATORS') {
    const isAllowed = (await can(session?.user as any, 'workPlanManage', isAdminOrDirectorRole(role))) || (await isSodOfPlan(params.id, userId));
    if (!isAllowed) {
      return NextResponse.json({ error: 'Only the assigned SOD, Director, or Admin can fill Drivers & Operators.' }, { status: 403 });
    }
  } else if (section === 'WORK_DISTRIBUTION') {
    if (!orgNodeId) {
      return NextResponse.json({ error: 'orgNodeId is required for a Work Distribution entry.' }, { status: 400 });
    }
    const isAllowed = await canUserFillNode({ id: userId, systemRole: role }, orgNodeId);
    if (!isAllowed) {
      return NextResponse.json(
        { error: 'You are not the head responsible for this unit/section, and are not Admin/Director.' },
        { status: 403 }
      );
    }
  }
  // OTHER_DISCUSSION and ANNOUNCEMENT: open to any signed-in staff member.

  // Agenda 4 is a single shared "TBM" entry (Action/Responsibility is always
  // the day's SOD) — each announcement is appended to it instead of making
  // everyone re-type the topic and SOD in a new entry of their own.
  if (section === 'ANNOUNCEMENT') {
    const points: string[] = (Array.isArray(discussionPoints) ? discussionPoints : [])
      .map((p: unknown) => String(p ?? '').trim())
      .filter(Boolean);
    if (points.length === 0) return NextResponse.json({ error: 'Type an announcement first.' }, { status: 400 });
    const existing = await prisma.sectionEntry.findFirst({
      where: { workPlanId: params.id, section: 'ANNOUNCEMENT' },
      orderBy: { order: 'asc' },
    });
    const entry = existing
      ? await prisma.sectionEntry.update({ where: { id: existing.id }, data: { topic: 'TBM', discussionPoints: { push: points } } })
      : await prisma.sectionEntry.create({
          data: {
            workPlanId: params.id,
            section,
            topic: 'TBM',
            discussionPoints: points,
            manpowerLines: [],
            createdByUserId: userId,
            order: 0,
          },
        });
    return NextResponse.json(entry, { status: existing ? 200 : 201 });
  }

  // Agenda 2 picks a shared Topic (see Topic model) instead of typing free
  // text — several units can attach their own entry to the same Topic. Any
  // signed-in user may pick from the list (just not create/rename Topics).
  let resolvedTopicId: string | null = null;
  if (section === 'WORK_DISTRIBUTION' && topicId) {
    const topicRow = await prisma.topic.findUnique({ where: { id: topicId } });
    if (!topicRow || !topicRow.active) {
      return NextResponse.json({ error: 'That Topic/Section is not available.' }, { status: 400 });
    }
    resolvedTopicId = topicId;
  }

  const count = await prisma.sectionEntry.count({ where: { workPlanId: params.id, section } });
  const entry = await prisma.sectionEntry.create({
    data: {
      workPlanId: params.id,
      section,
      orgNodeId: orgNodeId || null,
      topic: resolvedTopicId ? null : topic || null,
      topicId: resolvedTopicId,
      ...(items
        ? {
            ...flattenEntryItems(items),
            items: { create: items.map((it, i) => ({ order: i, text: it.text, manpowerLines: it.manpowerLines, weeklyItemId: it.weeklyItemId ?? null })) },
          }
        : { discussionPoints: discussionPoints || [], manpowerLines: manpowerLines || [] }),
      actionResponsible: actionResponsible || null,
      createdByUserId: userId,
      order: count,
    },
    include: {
      orgNode: true,
      createdBy: { select: { id: true, name: true, designation: true } },
      linkedTopic: { include: { project: true } },
      items: { orderBy: { order: 'asc' } },
    },
  });

  return NextResponse.json(entry, { status: 201 });
}
