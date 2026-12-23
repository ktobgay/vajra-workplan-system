import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { cleanEid, duplicateEidError, eidInUse } from '@/lib/eid';
import { parseProfile } from '@/lib/personProfile';
import { canManagePeople } from '@/lib/managementAccess';

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await canManagePeople(session.user))) return NextResponse.json({ error: 'Only Admin or Director can edit management staff.' }, { status: 403 });
  const row = await prisma.user.findUnique({ where: { id: params.id }, select: { id: true } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const profile = parseProfile(body);
  if ('error' in profile) return NextResponse.json({ error: profile.error }, { status: 400 });
  const data: Record<string, any> = { ...profile.data };
  if (body.name !== undefined) {
    const n = String(body.name ?? '').trim();
    if (!n) return NextResponse.json({ error: 'Full name is needed.' }, { status: 400 });
    data.name = n;
  }
  for (const key of ['designation', 'employmentType'] as const) {
    if (body[key] !== undefined) data[key] = typeof body[key] === 'string' ? body[key].trim() || null : null;
  }
  if (body.salaryPerDay !== undefined) data.salaryPerDay = body.salaryPerDay === '' || body.salaryPerDay === null ? null : Number(body.salaryPerDay);
  if (typeof body.active === 'boolean') data.active = body.active;
  if (typeof body.isManagement === 'boolean') data.isManagement = body.isManagement;
  if (body.eid !== undefined) {
    data.eid = cleanEid(body.eid);
    const taken = await eidInUse(data.eid, { kind: 'USER', id: params.id });
    if (taken) return NextResponse.json({ error: taken }, { status: 409 });
  }
  try {
    await prisma.user.update({ where: { id: params.id }, data });
  } catch (e) {
    const msg = duplicateEidError(e);
    if (msg) return NextResponse.json({ error: msg }, { status: 409 });
    throw e;
  }
  return NextResponse.json({ ok: true });
}

// Takes the person off the Management list. Someone with no login and no
// history is deleted outright; otherwise they are only unlisted.
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await canManagePeople(session.user))) return NextResponse.json({ error: 'Only Admin or Director can remove management staff.' }, { status: 403 });
  const row = await prisma.user.findUnique({ where: { id: params.id }, select: { email: true } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!row.email) {
    try {
      await prisma.user.delete({ where: { id: params.id } });
      await prisma.personPhoto.deleteMany({ where: { kind: 'USER', subjectId: params.id } });
      return NextResponse.json({ ok: true, deleted: true });
    } catch {
      // has history (attendance, attendees…) — fall through to unlisting
    }
  }
  await prisma.user.update({ where: { id: params.id }, data: { isManagement: false } });
  return NextResponse.json({ ok: true, deleted: false });
}
