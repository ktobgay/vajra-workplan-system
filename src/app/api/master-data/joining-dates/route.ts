import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { attendanceRoster, parseAttendanceDate, type AttendanceKind } from '@/lib/dailyAttendance';
import { getServiceStatus } from '@/lib/leavePolicy';
import { can, isAdminOrDirectorRole } from '@/lib/access';

type Me = { id: string; role?: string };

async function signedIn() {
  const session = await getServerSession(authOptions);
  const me = session?.user as Me | undefined;
  return me?.id ? me : null;
}

/** Edit: Admin, Director and unit heads normally (Access Control: "Edit joining dates"). */
async function canEdit(me: Me) {
  return can(me, 'joiningDates', async () => isAdminOrDirectorRole(me.role) || (await prisma.orgNodeHead.count({ where: { userId: me.id } })) > 0);
}

/** Everyone's joining date and where that puts them under the leave policy. */
export async function GET() {
  const me = await signedIn();
  if (!me) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const editable = await canEdit(me);
  if (!editable && !(await can(me, 'leaveViewAll', isAdminOrDirectorRole(me.role)))) {
    return NextResponse.json({ error: 'You don\'t have access to joining dates. Ask Admin if you need it.' }, { status: 403 });
  }

  const roster = await attendanceRoster();
  const rows = roster.flatMap((sec) =>
    sec.people.map((p) => {
      const svc = getServiceStatus(p.joiningDate);
      return {
        kind: p.kind,
        id: p.id,
        name: p.name,
        eid: p.eid,
        detail: p.detail || sec.title,
        department: p.department || sec.title,
        joiningDate: p.joiningDate,
        phase: svc.phase,
        phaseLabel: svc.phaseLabel,
      };
    })
  );
  return NextResponse.json({ rows, canEdit: editable });
}

/** Body: { kind, id, joiningDate: 'YYYY-MM-DD' | null }. */
export async function PATCH(req: NextRequest) {
  const me = await signedIn();
  if (!me) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await canEdit(me))) return NextResponse.json({ error: 'Only Admin, Director or unit heads can change joining dates.' }, { status: 403 });

  const body = await req.json().catch(() => null);
  const kind = body?.kind as AttendanceKind | undefined;
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (!kind || !id || !['USER', 'WORKER', 'DRIVER'].includes(kind)) {
    return NextResponse.json({ error: 'Valid kind and id are required.' }, { status: 400 });
  }
  const joiningDate = body?.joiningDate ? parseAttendanceDate(body.joiningDate) : null;
  if (body?.joiningDate && !joiningDate) return NextResponse.json({ error: 'Enter the date as YYYY-MM-DD.' }, { status: 400 });
  if (joiningDate && joiningDate.getTime() > Date.now() + 366 * 86400000) {
    return NextResponse.json({ error: 'That joining date is more than a year away.' }, { status: 400 });
  }

  const data = { joiningDate };
  const done =
    kind === 'USER'
      ? await prisma.user.updateMany({ where: { id }, data })
      : kind === 'WORKER'
        ? await prisma.worker.updateMany({ where: { id }, data })
        : await prisma.driverVehicle.updateMany({ where: { id }, data });
  if (done.count === 0) return NextResponse.json({ error: 'That person no longer exists.' }, { status: 404 });
  return NextResponse.json({ ok: true, joiningDate: joiningDate ? joiningDate.toISOString().slice(0, 10) : null });
}
