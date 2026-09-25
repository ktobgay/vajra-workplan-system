import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getSodGroupForDate } from '@/lib/sod';
import { canOpenWorkPlan } from '@/lib/org';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const plans = await prisma.workPlan.findMany({
    orderBy: { meetingDate: 'desc' },
    include: {
      sods: { include: { user: { select: { id: true, name: true, designation: true } } } },
      _count: { select: { entries: true, attendees: true } },
    },
  });
  return NextResponse.json(plans);
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const allowed = await canOpenWorkPlan({ id: (session.user as any).id, systemRole: (session.user as any).role });
  if (!allowed) {
    return NextResponse.json(
      {
        error:
          'Only Admin, Director, or the head of Project Engineer (Project Execution) / Project Coordinator (Documentation & Reporting) can open a new Work Plan.',
      },
      { status: 403 }
    );
  }

  const body = await req.json();
  const { projectName, meetingDate, startTime, endTime, venue, sodDate } = body;
  if (!meetingDate) return NextResponse.json({ error: 'meetingDate is required' }, { status: 400 });

  const resolvedProjectName = projectName || 'VCSC-2';
  const resolvedDate = new Date(meetingDate);

  const plan = await prisma.workPlan.create({
    data: {
      projectName: resolvedProjectName,
      meetingDate: resolvedDate,
      startTime,
      endTime,
      venue,
    },
  });

  // Attendees auto-populate from every active User — this is also the day's
  // attendance register (status defaults to PRESENT; the SOD/Admin/Director
  // marks anyone who isn't). See src/app/api/attendance/route.ts for the
  // Admin-only report built from these.
  const activeUsers = await prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, designation: true } });
  if (activeUsers.length > 0) {
    await prisma.attendee.createMany({
      data: activeUsers.map((u, i) => ({ workPlanId: plan.id, userId: u.id, name: u.name, designation: u.designation, order: i })),
    });
  }

  // Auto-assign SOD(s) from *today's* slot in the weekly rotation, not the
  // slot for meetingDate — a plan is normally filled in today for tomorrow's
  // work, and it's today's on-duty SOD doing the filling in, not tomorrow's.
  // sodDate is the browser's own local "today" (passed from the client) so
  // this doesn't depend on the server's own timezone; falls back to the
  // server's clock if the client didn't send one.
  const sodLookupDate = sodDate ? new Date(sodDate) : new Date();
  const sodGroup = await getSodGroupForDate(sodLookupDate);
  if (sodGroup && sodGroup.members.length > 0) {
    await prisma.workPlanSod.createMany({
      data: sodGroup.members.map((m) => ({ workPlanId: plan.id, userId: m.userId })),
      skipDuplicates: true,
    });
  }

  // Seed the 4 fixed agenda placeholders is not necessary — sections are
  // an enum, entries are created on demand under each section.

  // Work Distribution goes hand-in-hand with the Work Plan: same project and
  // date, created automatically so heads can start dispatching workers as
  // soon as they fill in Agenda 2.
  await prisma.workDistribution.create({
    data: {
      projectName: resolvedProjectName,
      distributionDate: resolvedDate,
      workPlanId: plan.id,
    },
  });

  return NextResponse.json(plan, { status: 201 });
}
