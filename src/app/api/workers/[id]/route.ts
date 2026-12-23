import { NextResponse } from 'next/server';
import { parseProfile } from '@/lib/personProfile';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { parseLeaveDate } from '@/lib/longLeave';
import { ojtRatesFrom5h } from '@/lib/otWages';
import { assignWorkerEid, cleanEid, duplicateEidError, eidInUse } from '@/lib/eid';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await prisma.worker.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const role = (session.user as any).role;
  if (!(await can(session?.user as any, 'masterWorkers', isAdminOrDirectorRole(role)))) {
    return NextResponse.json({ error: 'Only Admin or Director can manage Master Data.' }, { status: 403 });
  }

  const body = await req.json();
  if (body.category !== undefined && body.category !== null && body.category !== 'TECHNICIAN' && body.category !== 'MSW' && body.category !== 'OJT' && body.category !== 'FOREIGN' && body.category !== 'ASSISTANT') {
    return NextResponse.json({ error: 'category must be TECHNICIAN, MSW, OJT, FOREIGN, ASSISTANT, or null' }, { status: 400 });
  }
  const profile = parseProfile(body);
  if ('error' in profile) return NextResponse.json({ error: profile.error }, { status: 400 });
  const data: Record<string, any> = { ...profile.data };
  if (typeof body.inWorkPlanAttendees === 'boolean') data.inWorkPlanAttendees = body.inWorkPlanAttendees;
  for (const key of ['name', 'nationality', 'designation', 'dietPreference', 'onLongLeave', 'active'] as const)
    if (body[key] !== undefined) data[key] = body[key];
  if (body.category !== undefined) data.category = body.category || null;
  if (body.eid !== undefined) data.eid = cleanEid(body.eid);
  // Muster Roll payment details (CID and TPN also come through parseProfile)
  for (const key of ['accountNumber'] as const) {
    if (body[key] !== undefined) data[key] = typeof body[key] === 'string' ? body[key].trim().slice(0, 40) || null : null;
  }
  // Long leave for a period: From required, To optional (open-ended).
  if (body.longLeaveFrom !== undefined || body.longLeaveTo !== undefined) {
    const from = body.longLeaveFrom !== undefined ? parseLeaveDate(body.longLeaveFrom) : row.longLeaveFrom;
    const to = body.longLeaveTo !== undefined ? parseLeaveDate(body.longLeaveTo) : row.longLeaveTo;
    if (to && !from) return NextResponse.json({ error: 'Set the long leave start date first.' }, { status: 400 });
    if (from && to && to < from) return NextResponse.json({ error: 'Long leave end date is before the start date.' }, { status: 400 });
    data.longLeaveFrom = from;
    data.longLeaveTo = from ? to : null;
  }
  if (body.dailyWage !== undefined) {
    data.dailyWage = body.dailyWage === '' || body.dailyWage === null ? null : Number(body.dailyWage);
  }

  for (const key of ['otNormalWage', 'otOddWage'] as const) {
    if (body[key] !== undefined) data[key] = body[key] === '' || body[key] === null ? null : Number(body[key]);
  }
  // OJT: one OT rate for 5 OT hours, kept as a per-hour rate.
  if (body.otRatePer5h !== undefined) {
    Object.assign(data, ojtRatesFrom5h(body.otRatePer5h === '' || body.otRatePer5h === null ? null : Number(body.otRatePer5h)));
  }
  // Moving into or out of OJT changes what the OT rates mean — clear them so
  // they're entered again for the new category.
  if (data.category !== undefined && data.category !== row.category && (data.category === 'OJT' || row.category === 'OJT')) {
    data.otNormalWage = null;
    data.otOddWage = null;
  }

  const taken = await eidInUse(data.eid, { kind: 'WORKER', id: params.id });
  if (taken) return NextResponse.json({ error: taken }, { status: 409 });
  let updated;
  try {
    updated = await prisma.worker.update({ where: { id: params.id }, data });
  } catch (e) {
    const msg = duplicateEidError(e);
    if (msg) return NextResponse.json({ error: msg }, { status: 409 });
    throw e;
  }
  // New category or designation → new generated EID (MSW / Foreign / Assistant / OJT).
  const regroup = (data.category !== undefined && data.category !== row.category) || (data.designation !== undefined && data.designation !== row.designation);
  if (regroup && body.eid === undefined) updated = { ...updated, eid: await assignWorkerEid(params.id) };

  // Wages are only ever changed here in Master Data. Rosters that are still
  // open (DRAFT) pick up the new rates; published (locked) days keep the
  // rates they were closed with.
  const pay: Record<string, number | null> = {};
  if ('dailyWage' in data) pay.wage = data.dailyWage;
  if ('otNormalWage' in data) pay.otNormalWage = data.otNormalWage;
  if ('otOddWage' in data) pay.otOddWage = data.otOddWage;
  if (Object.keys(pay).length > 0) {
    await prisma.workDistributionWorker.updateMany({
      where: { workerId: params.id, workDistribution: { status: 'DRAFT' } },
      data: pay,
    });
  }
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await prisma.worker.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const role = (session.user as any).role;
  if (!(await can(session?.user as any, 'masterWorkers', isAdminOrDirectorRole(role)))) {
    return NextResponse.json({ error: 'Only Admin or Director can manage Master Data.' }, { status: 403 });
  }

  await prisma.worker.delete({ where: { id: params.id } });
  await prisma.personPhoto.deleteMany({ where: { kind: 'WORKER', subjectId: params.id } });
  return NextResponse.json({ ok: true });
}
