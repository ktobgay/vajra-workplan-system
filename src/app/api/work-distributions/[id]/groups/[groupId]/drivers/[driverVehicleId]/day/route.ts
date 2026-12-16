import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode, getGroupOrgNodeId } from '@/lib/org';
import { REGULAR_DAY_HOURS, parseOtParts } from '@/lib/otWages';

/**
 * Day-end Regular Hours / OT Hrs for a driver Mechanical named as labour in
 * this group's Work Plan entry (see plannedDriversByGroup). Body: { hours?,
 * otHours? }. Only the group's own head (or Admin/Director) may enter it.
 */
export async function PATCH(req: Request, { params }: { params: { id: string; groupId: string; driverVehicleId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id }, select: { status: true } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (dist.status === 'PUBLISHED') return NextResponse.json({ error: 'Roster is published and locked.' }, { status: 423 });

  const group = await prisma.workDistributionGroup.findUnique({ where: { id: params.groupId }, select: { workDistributionId: true } });
  if (!group || group.workDistributionId !== params.id) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const orgNodeId = await getGroupOrgNodeId(params.groupId);
  const user = { id: (session.user as any).id, systemRole: (session.user as any).role };
  if (!orgNodeId || !(await canUserFillNode(user, orgNodeId))) {
    return NextResponse.json({ error: 'You are not the head responsible for this unit/section.' }, { status: 403 });
  }

  const driver = await prisma.driverVehicle.findUnique({ where: { id: params.driverVehicleId }, select: { id: true } });
  if (!driver) return NextResponse.json({ error: 'Driver not found' }, { status: 404 });

  const body = await req.json();
  const data: { hours?: number; otHours?: number | null; otOddHours?: number | null } = {};
  if (body.hours !== undefined) {
    const h = Number(body.hours);
    if (body.hours === '' || !Number.isFinite(h) || h < 0 || h > REGULAR_DAY_HOURS) {
      return NextResponse.json({ error: `Regular hours must be between 0 and ${REGULAR_DAY_HOURS} — put the extra under OT Hrs.` }, { status: 400 });
    }
    data.hours = h;
  }
  const otParts = parseOtParts(body);
  if (typeof otParts === 'string') return NextResponse.json({ error: otParts }, { status: 400 });
  if (otParts) {
    data.otHours = otParts.otHours;
    data.otOddHours = otParts.otOddHours;
  } else if (body.otHours !== undefined) {
    const o = body.otHours === '' || body.otHours == null ? null : Number(body.otHours);
    if (o != null && (!Number.isFinite(o) || o < 0)) return NextResponse.json({ error: 'OT hours must be 0 or more.' }, { status: 400 });
    data.otHours = o;
    data.otOddHours = null;
  }
  if (Object.keys(data).length === 0) return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });

  const row = await prisma.workDistributionDriverDay.upsert({
    where: { groupId_driverVehicleId: { groupId: params.groupId, driverVehicleId: params.driverVehicleId } },
    create: { groupId: params.groupId, driverVehicleId: params.driverVehicleId, workDistributionId: params.id, hours: data.hours ?? REGULAR_DAY_HOURS, otHours: data.otHours ?? null, otOddHours: data.otOddHours ?? null },
    update: data,
  });
  return NextResponse.json(row);
}
