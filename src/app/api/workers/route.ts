import { NextResponse } from 'next/server';
import { parseProfile } from '@/lib/personProfile';
import { PROFILE_KEYS } from '@/lib/personProfileFields';
import { photoTimes } from '@/lib/personPhoto';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getAncestorIds } from '@/lib/org';
import { parseAttendanceDate, unavailableForDate } from '@/lib/dailyAttendance';
import { isOnLongLeave } from '@/lib/longLeave';
import { ojtRatesFrom5h } from '@/lib/otWages';
import { assignWorkerEid, cleanEid, duplicateEidError, eidInUse, ensureWorkerEids } from '@/lib/eid';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  await ensureWorkerEids();
  const { searchParams } = new URL(req.url);
  const activeOnly = searchParams.get('activeOnly') === '1';
  const orgNodeId = searchParams.get('orgNodeId');

  const where: any = {};
  if (activeOnly) where.active = true;

  // Worker itself carries no unit scoping — the scoping signal comes
  // entirely from ManpowerType.orgNodeId (see that model's comment). Match
  // by exact designation text against whichever manpower types belong to
  // this org node, an ancestor of it (a Section-level scope also covers all
  // of that section's units, same as head resolution elsewhere), or are left
  // unscoped/shared. A worker whose designation doesn't match any manpower
  // type at all (e.g. hand-typed, no matching Master Data row) won't show up
  // for a scoped request — only for the unfiltered/company-wide listing.
  if (orgNodeId) {
    const ancestorIds = await getAncestorIds(orgNodeId);
    const scopedTypes = await prisma.manpowerType.findMany({
      where: { active: true, OR: [{ orgNodes: { some: { id: { in: [orgNodeId, ...ancestorIds] } } } }, { orgNodes: { none: {} } }] },
      select: { label: true },
    });
    where.designation = { in: scopedTypes.map((t) => t.label) };
  }

  let rows = await prisma.worker.findMany({
    where,
    orderBy: { order: 'asc' },
  });
  // ?date=YYYY-MM-DD — flag anyone the SOD marked Absent/Leave in that day's roll call.
  const date = parseAttendanceDate(searchParams.get('date'));
  // onLongLeave is what applies on that day (today without a date): the
  // "until further notice" flag or a long-leave date range covering the day.
  // onLongLeaveSet is the stored flag itself, for editing in Master Data.
  const leaveDay = date ?? new Date();
  // Personal details (phone, blood group, address, CID…) are only for Admin/Director; every signed-in user gets this list.
  const role = (session.user as any).role;
  const hide = (await can(session.user as any, 'personalDetails', isAdminOrDirectorRole(role)))
    ? {}
    : Object.fromEntries([...PROFILE_KEYS.filter((k) => k !== 'joiningDate'), 'accountNumber'].map((k) => [k, null]));
  const photoAt = await photoTimes('WORKER');
  const withLeave = <T extends { id: string; onLongLeave: boolean; longLeaveFrom: Date | null; longLeaveTo: Date | null }>(r: T) => ({
    ...r,
    ...hide,
    photoAt: photoAt.get(r.id) ?? null,
    onLongLeaveSet: r.onLongLeave,
    onLongLeave: isOnLongLeave(r, leaveDay),
  });
  if (date) {
    const { workerIds } = await unavailableForDate(date);
    // Confirmed reservations for that day: a worker booked by this unit joins
    // its picker even if they belong to another unit; one booked by another
    // unit is flagged so this unit can't take them.
    const reservations = await prisma.workerReservation.findMany({
      where: { date, status: 'ACCEPTED' },
      include: { forOrgNode: { select: { id: true, name: true } } },
    });
    const byWorker = new Map(reservations.map((r) => [r.workerId, r.forOrgNode]));
    if (orgNodeId) {
      const extraIds = reservations.filter((r) => r.forOrgNodeId === orgNodeId && !rows.some((w) => w.id === r.workerId)).map((r) => r.workerId);
      if (extraIds.length > 0) {
        const extra = await prisma.worker.findMany({ where: { id: { in: extraIds }, ...(activeOnly ? { active: true } : {}) } });
        rows = [...rows, ...extra];
      }
    }
    return NextResponse.json(
      rows.map((r) => {
        const res = byWorker.get(r.id);
        return {
          ...withLeave(r),
          unavailable: workerIds.has(r.id),
          reservedHere: !!res && !!orgNodeId && res.id === orgNodeId,
          reservedFor: res && (!orgNodeId || res.id !== orgNodeId) ? res.name : null,
        };
      })
    );
  }
  return NextResponse.json(rows.map(withLeave));
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const { name, nationality, designation, dietPreference, dailyWage, otNormalWage, otOddWage, otRatePer5h, category, eid } = body;
  const profile = parseProfile(body);
  if ('error' in profile) return NextResponse.json({ error: profile.error }, { status: 400 });
  const num = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number(v));
  if (!name || !designation) return NextResponse.json({ error: 'name and designation are required' }, { status: 400 });
  if (category !== undefined && category !== null && category !== 'TECHNICIAN' && category !== 'MSW' && category !== 'OJT' && category !== 'FOREIGN' && category !== 'ASSISTANT') {
    return NextResponse.json({ error: 'category must be TECHNICIAN, MSW, OJT, FOREIGN, ASSISTANT, or null' }, { status: 400 });
  }
  const ojt = category === 'OJT' ? ojtRatesFrom5h(num(otRatePer5h)) : null;

  const role = (session.user as any).role;
  if (!(await can(session?.user as any, 'masterWorkers', isAdminOrDirectorRole(role)))) {
    return NextResponse.json({ error: 'Only Admin or Director can manage Master Data.' }, { status: 403 });
  }

  const count = await prisma.worker.count();
  const taken = await eidInUse(cleanEid(eid), { kind: 'WORKER' });
  if (taken) return NextResponse.json({ error: taken }, { status: 409 });
  let row;
  try {
  row = await prisma.worker.create({
    data: {
      name,
      eid: cleanEid(eid),
      nationality: nationality === 'FOREIGN_WORKER' ? 'FOREIGN_WORKER' : 'NATIONAL',
      designation,
      category: category || null,
      dietPreference: dietPreference === 'VEG' || dietPreference === 'NON_VEG' ? dietPreference : null,
      dailyWage: num(dailyWage),
      otNormalWage: ojt ? ojt.otNormalWage : num(otNormalWage),
      otOddWage: ojt ? ojt.otOddWage : num(otOddWage),
      accountNumber: typeof body.accountNumber === 'string' ? body.accountNumber.trim().slice(0, 40) || null : null,
      inWorkPlanAttendees: body.inWorkPlanAttendees === true,
      ...profile.data,
      order: count,
    },
  });
  } catch (e) {
    const msg = duplicateEidError(e);
    if (msg) return NextResponse.json({ error: msg }, { status: 409 });
    throw e;
  }
  if (!row.eid) row = { ...row, eid: await assignWorkerEid(row.id) };
  return NextResponse.json(row, { status: 201 });
}
