import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { cleanEid, duplicateEidError, eidInUse } from '@/lib/eid';
import { parseProfile, profileSelect } from '@/lib/personProfile';
import { canManagePeople } from '@/lib/managementAccess';

const managementSelect = {
  id: true,
  name: true,
  eid: true,
  designation: true,
  employmentType: true,
  salaryPerDay: true,
  active: true,
  email: true,
  systemRole: true,
  ...profileSelect,
} as const;

// Master Data → Management: the staff on the work plan attendees, SOD rotation
// and daily attendance (logins made only for system access are not listed).
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const all = new URL(req.url).searchParams.get('all') === '1';
  const rows = await prisma.user.findMany({
    where: { isManagement: true, ...(all ? {} : { active: true }) },
    orderBy: { name: 'asc' },
    select: managementSelect,
  });
  const photos = await prisma.personPhoto.findMany({ where: { kind: 'USER', subjectId: { in: rows.map((r) => r.id) } }, select: { subjectId: true, updatedAt: true } });
  const photoAt = new Map(photos.map((p) => [p.subjectId, p.updatedAt.getTime()]));
  const canEdit = await canManagePeople(session.user);
  return NextResponse.json({
    canEdit,
    rows: rows.map(({ email, ...r }) => ({ ...r, hasLogin: !!email, photoAt: photoAt.get(r.id) ?? null })),
  });
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await canManagePeople(session.user))) return NextResponse.json({ error: 'Only Admin or Director can add management staff.' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) return NextResponse.json({ error: 'Full name is needed.' }, { status: 400 });
  const profile = parseProfile(body);
  if ('error' in profile) return NextResponse.json({ error: profile.error }, { status: 400 });
  const eid = cleanEid(body.eid);
  const taken = await eidInUse(eid, { kind: 'USER' });
  if (taken) return NextResponse.json({ error: taken }, { status: 409 });

  try {
    const row = await prisma.user.create({
      data: {
        name,
        eid,
        designation: typeof body.designation === 'string' ? body.designation.trim() || null : null,
        employmentType: typeof body.employmentType === 'string' ? body.employmentType.trim() || null : null,
        salaryPerDay: body.salaryPerDay === '' || body.salaryPerDay == null ? null : Number(body.salaryPerDay),
        isManagement: true,
        ...profile.data,
      },
      select: { id: true },
    });
    return NextResponse.json(row, { status: 201 });
  } catch (e) {
    const msg = duplicateEidError(e);
    if (msg) return NextResponse.json({ error: msg }, { status: 409 });
    throw e;
  }
}
