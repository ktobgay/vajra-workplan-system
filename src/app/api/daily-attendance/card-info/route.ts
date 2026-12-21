import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

/** Blood group and emergency contact printed on the ID card (Admin/Director only). */
export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  if (!(await can(session?.user as any, 'attendanceCards', isAdminOrDirectorRole(role)))) return NextResponse.json({ error: 'Only Admin or Director can change ID card details.' }, { status: 403 });

  const body = await req.json().catch(() => null);
  const kind = body?.kind as 'USER' | 'WORKER' | 'DRIVER' | undefined;
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  const bloodGroup = typeof body?.bloodGroup === 'string' ? body.bloodGroup.trim() || null : null;
  const emergencyContact = typeof body?.emergencyContact === 'string' ? body.emergencyContact.trim() || null : null;

  if (!kind || !id) {
    return NextResponse.json({ error: 'kind and id are required' }, { status: 400 });
  }

  if (kind === 'USER') {
    await prisma.user.update({ where: { id }, data: { bloodGroup, emergencyContact } });
  } else if (kind === 'WORKER') {
    await prisma.worker.update({ where: { id }, data: { bloodGroup, emergencyContact } });
  } else if (kind === 'DRIVER') {
    await prisma.driverVehicle.update({ where: { id }, data: { bloodGroup, emergencyContact } });
  } else {
    return NextResponse.json({ error: 'Invalid kind' }, { status: 400 });
  }

  return NextResponse.json({ ok: true, bloodGroup, emergencyContact });
}
