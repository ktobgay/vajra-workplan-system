import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

/**
 * Blood group and emergency contact printed on the ID card, and the documents
 * link opened when the card's QR is scanned (those who print cards only).
 */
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

  // Only sent by the ID card popup; left alone when missing.
  let documentsUrl: string | null | undefined = undefined;
  if (typeof body?.documentsUrl === 'string') {
    const v = body.documentsUrl.trim();
    if (v && (!/^https:\/\/\S+$/i.test(v) || v.length > 1000)) {
      return NextResponse.json({ error: 'The documents link must be a full https:// web link.' }, { status: 400 });
    }
    documentsUrl = v || null;
  }

  if (!kind || !id) {
    return NextResponse.json({ error: 'kind and id are required' }, { status: 400 });
  }

  if (kind === 'USER') {
    await prisma.user.update({ where: { id }, data: { bloodGroup, emergencyContact, documentsUrl } });
  } else if (kind === 'WORKER') {
    await prisma.worker.update({ where: { id }, data: { bloodGroup, emergencyContact, documentsUrl } });
  } else if (kind === 'DRIVER') {
    await prisma.driverVehicle.update({ where: { id }, data: { bloodGroup, emergencyContact, documentsUrl } });
  } else {
    return NextResponse.json({ error: 'Invalid kind' }, { status: 400 });
  }

  return NextResponse.json({ ok: true, bloodGroup, emergencyContact, documentsUrl });
}
