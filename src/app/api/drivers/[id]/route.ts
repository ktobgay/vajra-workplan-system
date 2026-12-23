import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { cleanEid, duplicateEidError, eidInUse } from '@/lib/eid';
import { canManageDriverVehicleMasterData } from '@/lib/org';
import { parseProfile } from '@/lib/personProfile';

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await prisma.driverVehicle.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (!(await canManageDriverVehicleMasterData({ id: (session.user as any).id, systemRole: (session.user as any).role }))) {
    return NextResponse.json({ error: 'Only Admin, Director or the Mechanical unit head can manage Drivers & Vehicles.' }, { status: 403 });
  }

  const body = await req.json();
  const data: Record<string, any> = {};
  for (const key of ['driverName', 'vehicle', 'vehicleNumberPlate', 'active'] as const) if (body[key] !== undefined) data[key] = body[key];
  // Muster Roll payment details
  if (body.eid !== undefined) data.eid = cleanEid(body.eid);
  // CID, TPN and the rest of the personal details go through parseProfile.
  const profile = parseProfile(body);
  if ('error' in profile) return NextResponse.json({ error: profile.error }, { status: 400 });
  Object.assign(data, profile.data);
  if (body.employmentType !== undefined) data.employmentType = typeof body.employmentType === 'string' ? body.employmentType.trim().slice(0, 40) || null : null;
  for (const key of ['accountNumber'] as const) {
    if (body[key] !== undefined) data[key] = typeof body[key] === 'string' ? body[key].trim().slice(0, 40) || null : null;
  }
  if (body.rate !== undefined) data.rate = body.rate === '' || body.rate == null ? null : Number(body.rate);
  if (body.dailyWage !== undefined) data.dailyWage = body.dailyWage === '' || body.dailyWage == null ? null : Number(body.dailyWage);
  for (const key of ['otNormalWage', 'otOddWage'] as const) {
    if (body[key] !== undefined) data[key] = body[key] === '' || body[key] == null ? null : Number(body[key]);
  }

  const taken = await eidInUse(data.eid, { kind: 'DRIVER', id: params.id });
  if (taken) return NextResponse.json({ error: taken }, { status: 409 });
  let updated;
  try {
    updated = await prisma.driverVehicle.update({ where: { id: params.id }, data });
  } catch (e) {
    const msg = duplicateEidError(e);
    if (msg) return NextResponse.json({ error: msg }, { status: 409 });
    throw e;
  }
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await prisma.driverVehicle.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (!(await canManageDriverVehicleMasterData({ id: (session.user as any).id, systemRole: (session.user as any).role }))) {
    return NextResponse.json({ error: 'Only Admin, Director or the Mechanical unit head can manage Drivers & Vehicles.' }, { status: 403 });
  }

  await prisma.driverVehicle.delete({ where: { id: params.id } });
  await prisma.personPhoto.deleteMany({ where: { kind: 'DRIVER', subjectId: params.id } });
  return NextResponse.json({ ok: true });
}
