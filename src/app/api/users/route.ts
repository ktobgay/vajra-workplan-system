import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import bcrypt from 'bcryptjs';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can } from '@/lib/access';
import { cleanEid, duplicateEidError, eidInUse } from '@/lib/eid';

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const role = (session.user as any).role;
  // `all=1` (Admin only) also returns deactivated users, for the Users management page.
  const includeInactive = searchParams.get('all') === '1' && (await can(session.user as any, 'users', role === 'ADMIN'));
  // ?management=1 — the Management master data list (SOD rotation, attendees).
  // ?noLogin=1 (Users page) — management staff who don't have a login yet.
  // Otherwise: people with a login (heads, Users page).
  const management = searchParams.get('management') === '1';
  const noLogin = searchParams.get('noLogin') === '1';

  const users = await prisma.user.findMany({
    where: management
      ? { active: true, isManagement: true }
      : noLogin
        ? { active: true, isManagement: true, email: null }
        : { ...(includeInactive ? {} : { active: true }), email: { not: null } },
    select: {
      id: true,
      name: true,
      eid: true,
      email: true,
      designation: true,
      systemRole: true,
      piuRole: true,
      customPiuRoleId: true,
      customPiuRole: { select: { id: true, label: true } },
      salaryPerDay: true,
      active: true,
      isManagement: true,
    },
    orderBy: { name: 'asc' },
  });
  return NextResponse.json(users);
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session || !(await can(session.user as any, 'users', role === 'ADMIN'))) {
    return NextResponse.json({ error: 'Only Admin can create users' }, { status: 403 });
  }

  const body = await req.json();
  const { name, email, password, designation, systemRole, eid, managementUserId } = body;
  if (systemRole === 'ADMIN' && role !== 'ADMIN') return NextResponse.json({ error: 'Only Admin can give the Admin role.' }, { status: 403 });
  if (!email || !password || (!name && !managementUserId)) {
    return NextResponse.json({ error: 'name, email, password are required' }, { status: 400 });
  }

  const existing = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
  if (existing) return NextResponse.json({ error: 'Email already in use' }, { status: 409 });

  // A login for someone already in Management master data: same person, no copy.
  if (managementUserId) {
    const person = await prisma.user.findUnique({ where: { id: String(managementUserId) }, select: { id: true, email: true } });
    if (!person) return NextResponse.json({ error: 'That person is no longer in Management.' }, { status: 404 });
    if (person.email) return NextResponse.json({ error: 'That person already has a login.' }, { status: 409 });
    const user = await prisma.user.update({
      where: { id: person.id },
      data: { email: email.toLowerCase().trim(), passwordHash: await bcrypt.hash(password, 10), systemRole: systemRole || 'STAFF' },
      select: { id: true, name: true, eid: true, email: true, designation: true, systemRole: true },
    });
    return NextResponse.json(user, { status: 201 });
  }
  const taken = await eidInUse(cleanEid(eid), { kind: 'USER' });
  if (taken) return NextResponse.json({ error: taken }, { status: 409 });

  const user = await prisma.user.create({
    data: {
      name,
      email: email.toLowerCase().trim(),
      passwordHash: await bcrypt.hash(password, 10),
      designation: designation || null,
      systemRole: systemRole || 'STAFF',
      eid: cleanEid(eid),
      // A login made here is for system access only; list the person in
      // Management from Master Data if they belong there.
      isManagement: body.isManagement === true,
    },
    select: { id: true, name: true, eid: true, email: true, designation: true, systemRole: true },
  }).catch((e) => {
    if (duplicateEidError(e)) return null;
    throw e;
  });
  if (!user) return NextResponse.json({ error: 'That EID is already used by someone else.' }, { status: 409 });

  return NextResponse.json(user, { status: 201 });
}
