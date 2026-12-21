import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { currentAttendeeStatus } from '@/lib/attendance';
import { can, isAdminOrDirectorRole } from '@/lib/access';

/**
 * Attendance is read straight off Attendee rows — every Work Plan's
 * attendee list auto-populates from active Users and defaults to PRESENT
 * (see POST /api/work-plans and its duplicate route), so this is just a
 * company-wide view across days, not a separate tracked dataset. Admin-only,
 * on purpose — same "no Director bypass" pattern as the other strictly
 * Admin-only report screens (see e.g. Master Data → Store & Procurement).
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await can(session.user as any, 'attendanceLog', role === 'ADMIN'))) return NextResponse.json({ error: 'Only Admin can view attendance.' }, { status: 403 });

  const plans = await prisma.workPlan.findMany({
    orderBy: { meetingDate: 'desc' },
    select: {
      id: true,
      meetingDate: true,
      attendees: {
        orderBy: { order: 'asc' },
        select: {
          id: true,
          name: true,
          designation: true,
          status: true,
          remark: true,
          userId: true,
          user: { select: { name: true, designation: true } },
        },
      },
    },
  });

  // Same live-derive as GET /api/work-plans/[id]: a linked attendee always
  // shows the User's *current* name/designation, not a stale snapshot.
  const withLiveNames = plans.map((p) => ({
    ...p,
    attendees: p.attendees.map((a) => ({
      id: a.id,
      status: currentAttendeeStatus(a.status),
      remark: a.remark,
      userId: a.userId,
      name: a.user?.name ?? a.name,
      designation: a.user?.designation ?? a.designation,
    })),
  }));

  return NextResponse.json(withLiveNames);
}
