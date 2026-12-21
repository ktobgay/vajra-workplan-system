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

  const users = await prisma.user.findMany({
    where: includeInactive ? {} : { active: true },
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
  const { name, email, password, designation, systemRole, eid } = body;
  if (systemRole === 'ADMIN' && role !== 'ADMIN') return NextResponse.json({ error: 'Only Admin can give the Admin role.' }, { status: 403 });
  if (!name || !email || !password) {
    return NextResponse.json({ error: 'name, email, password are required' }, { status: 400 });
  }

  const existing = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
  if (existing) return NextResponse.json({ error: 'Email already in use' }, { status: 409 });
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
    },
    select: { id: true, name: true, eid: true, email: true, designation: true, systemRole: true },
  }).catch((e) => {
    if (duplicateEidError(e)) return null;
    throw e;
  });
  if (!user) return NextResponse.json({ error: 'That EID is already used by someone else.' }, { status: 409 });

  return NextResponse.json(user, { status: 201 });
}
