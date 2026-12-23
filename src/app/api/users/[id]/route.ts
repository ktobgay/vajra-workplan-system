import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import bcrypt from 'bcryptjs';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can } from '@/lib/access';
import { cleanEid, duplicateEidError, eidInUse } from '@/lib/eid';

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const isSelf = (session.user as any).id === params.id;
  // Admin, or someone Admin allowed to manage Users (who can't touch Admin accounts).
  const manage = await can(session.user as any, 'users', role === 'ADMIN');
  const body = await req.json();

  // Changing your *own* password always needs your current one -- Admin
  // included (Admin resets other people's passwords without it).
  if (isSelf && body.password) {
    const user = await prisma.user.findUnique({ where: { id: params.id } });
    if (!user) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const currentOk = !!body.currentPassword && !!user.passwordHash && (await bcrypt.compare(body.currentPassword, user.passwordHash));
    if (!currentOk) {
      return NextResponse.json({ error: 'Current password is incorrect.' }, { status: 403 });
    }
    if (String(body.password).length < 6) {
      return NextResponse.json({ error: 'New password must be at least 6 characters.' }, { status: 400 });
    }
    if (user.passwordHash && (await bcrypt.compare(body.password, user.passwordHash))) {
      return NextResponse.json({ error: 'New password must be different from the current password.' }, { status: 400 });
    }

    await prisma.user.update({ where: { id: params.id }, data: { passwordHash: await bcrypt.hash(body.password, 10) } });
    if (!manage) return NextResponse.json({ ok: true });
    delete body.password; // Admin may have sent other fields too -- apply those below.
  }

  if (manage) {
    if (role !== 'ADMIN') {
      const target = await prisma.user.findUnique({ where: { id: params.id }, select: { systemRole: true } });
      if (target?.systemRole === 'ADMIN' || body.systemRole === 'ADMIN') {
        return NextResponse.json({ error: 'Only Admin can change Admin accounts or give the Admin role.' }, { status: 403 });
      }
    }
    const data: Record<string, any> = {};
    for (const key of ['name', 'designation', 'systemRole', 'active'] as const) if (body[key] !== undefined) data[key] = body[key];
    if (typeof body.isManagement === 'boolean') data.isManagement = body.isManagement;
    // A user has either a built-in PIU role or an Admin-defined one, never
    // both — setting one always clears the other.
    if (body.piuRole !== undefined) {
      data.piuRole = body.piuRole || null;
      if (body.piuRole) data.customPiuRoleId = null;
    }
    if (body.customPiuRoleId !== undefined) {
      data.customPiuRoleId = body.customPiuRoleId || null;
      if (body.customPiuRoleId) data.piuRole = null;
    }
    if (body.salaryPerDay !== undefined) {
      data.salaryPerDay = body.salaryPerDay === '' || body.salaryPerDay === null ? null : Number(body.salaryPerDay);
    }
    if (body.password) data.passwordHash = await bcrypt.hash(body.password, 10);
    if (body.eid !== undefined) data.eid = cleanEid(body.eid);

    const taken = await eidInUse(data.eid, { kind: 'USER', id: params.id });
    if (taken) return NextResponse.json({ error: taken }, { status: 409 });
    let updated;
    try {
    updated = await prisma.user.update({
      where: { id: params.id },
      data,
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
    });
    } catch (e) {
      const msg = duplicateEidError(e);
      if (msg) return NextResponse.json({ error: msg }, { status: 409 });
      throw e;
    }
    return NextResponse.json(updated);
  }

  return NextResponse.json({ error: 'Only Admin can edit other users.' }, { status: 403 });
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session || !(await can(session.user as any, 'users', role === 'ADMIN'))) {
    return NextResponse.json({ error: 'Only Admin can delete users' }, { status: 403 });
  }
  if (role !== 'ADMIN') {
    const target = await prisma.user.findUnique({ where: { id: params.id }, select: { systemRole: true } });
    if (target?.systemRole === 'ADMIN') return NextResponse.json({ error: 'Only Admin can delete an Admin account.' }, { status: 403 });
  }
  if ((session.user as any).id === params.id) {
    return NextResponse.json({ error: 'You cannot delete your own account.' }, { status: 400 });
  }

  try {
    await prisma.user.delete({ where: { id: params.id } });
  } catch {
    return NextResponse.json(
      {
        error:
          'This user has existing activity (head assignments, work plans, entries, etc.) and cannot be permanently deleted — deactivate them instead.',
      },
      { status: 409 }
    );
  }
  return NextResponse.json({ ok: true });
}
