import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { hasWorkDone } from '@/lib/workDone';
import { getNodesUserCanFill } from '@/lib/org';
import { currentAttendeeStatus } from '@/lib/attendance';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const plan = await prisma.workPlan.findUnique({
    where: { id: params.id },
    include: {
      sods: { include: { user: { select: { id: true, name: true, designation: true } } } },
      attendees: {
        orderBy: { order: 'asc' },
        include: { user: { select: { id: true, name: true, designation: true } } },
      },
      entries: {
        orderBy: { order: 'asc' },
        include: {
          orgNode: true,
          createdBy: { select: { id: true, name: true, designation: true } },
          linkedTopic: { include: { project: true } },
          manpowerRequisitions: {
            orderBy: { order: 'asc' },
            include: {
              targetOrgNode: { select: { id: true, name: true } },
              fulfillments: { select: { id: true } },
            },
          },
          workDistributionGroup: { select: { drivers: { select: { driverVehicleId: true } } } },
          items: { orderBy: { order: 'asc' }, select: { id: true, text: true, manpowerLines: true, weeklyItemId: true } },
        },
      },
      workDistribution: { select: { id: true } },
    },
  });
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // An attendee linked to a User should always show that user's *current*
  // name/designation, not whatever was typed in at the moment they were
  // added — the stored name/designation columns only matter as a snapshot
  // for guest attendees with no linked User account.
  const withLiveAttendees = {
    ...plan,
    attendees: plan.attendees.map((a) => ({
      ...a,
      status: currentAttendeeStatus(a.status),
      name: a.user?.name ?? a.name,
      designation: a.user?.designation ?? a.designation,
    })),
    // Same live-derive: an Agenda 2 entry's displayed topic always reflects
    // its linked Topic's *current* name, not a stale free-text snapshot.
    entries: plan.entries.map((e) => ({
      ...e,
      topic: e.linkedTopic?.name ?? e.topic,
    })),
  };

  // Meeting Info, Attendees, and other units' Agenda 2 entries are
  // Admin/Director-only — enforced here, not just hidden in the UI, so a
  // non-admin can't see them by reading the API response directly. Everyone
  // still sees Agenda 1/3/4 (open floor) and their own unit's Agenda 2 rows.
  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  if (await can(session?.user as any, 'workPlanManage', isAdminOrDirectorRole(role))) {
    return NextResponse.json(withLiveAttendees);
  }
  const myNodes = await getNodesUserCanFill(userId, role);
  const myNodeIds = new Set(myNodes.map((n) => n.id));
  const restricted = {
    ...withLiveAttendees,
    startTime: null,
    endTime: null,
    venue: null,
    sods: [],
    attendees: [],
    entries: withLiveAttendees.entries.filter((e) => e.section !== 'WORK_DISTRIBUTION' || (e.orgNode && myNodeIds.has(e.orgNode.id))),
  };
  return NextResponse.json(restricted);
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const plan = await prisma.workPlan.findUnique({ where: { id: params.id } });
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (plan.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'This plan is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
  }

  const role = (session.user as any).role;
  // Meeting Info is Admin/Director-only to view at all (see the Work Plan
  // page) — editing follows the same line, no SOD exception.
  if (!(await can(session?.user as any, 'workPlanManage', isAdminOrDirectorRole(role)))) {
    return NextResponse.json({ error: 'Only Admin or Director can edit meeting info.' }, { status: 403 });
  }

  const body = await req.json();
  const allowed = ['projectName', 'startTime', 'endTime', 'venue'];
  const data: Record<string, any> = {};
  for (const key of allowed) if (body[key] !== undefined) data[key] = body[key];
  if (body.meetingDate) data.meetingDate = new Date(body.meetingDate);

  const updated = await prisma.workPlan.update({ where: { id: params.id }, data });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session || (!(await can(session?.user as any, 'workPlanManage', isAdminOrDirectorRole(role))))) {
    return NextResponse.json({ error: 'Only Admin or Director can delete a plan' }, { status: 403 });
  }
  if (await hasWorkDone({ group: { workDistribution: { workPlanId: params.id } } })) {
    return NextResponse.json({ error: 'Work done is measured on this day. Delete those measurements first.' }, { status: 409 });
  }
  await prisma.workPlan.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
