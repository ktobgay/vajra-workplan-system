import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { driverVehicleLabel } from '@/lib/driverVehicle';
import { notSafetyItems } from '@/lib/safetyStore';
import { getClaimedQuantities } from '@/lib/toolStock';
import { hasWeeklyExtras } from '@/lib/weeklyExtras';

export const dynamic = 'force-dynamic';

// What a head can plan for a weekly item: the stores' materials (the same list
// as Work Distribution, with what is free now) and the drivers & vehicles.
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!hasWeeklyExtras()) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [tools, claimed, vehicles] = await Promise.all([
    prisma.toolEquipment.findMany({
      where: { AND: [await notSafetyItems()], active: true },
      orderBy: { order: 'asc' },
      select: { id: true, code: true, name: true, specification: true, unit: true, quantity: true, orgNode: { select: { name: true } } },
    }),
    getClaimedQuantities(),
    prisma.driverVehicle.findMany({ where: { active: true }, orderBy: { order: 'asc' }, select: { id: true, driverName: true, vehicle: true } }),
  ]);
  return NextResponse.json({
    materials: tools.map(({ quantity, orgNode, ...t }) => ({ ...t, store: orgNode?.name ?? 'All stores', free: quantity == null ? null : Math.max(quantity - (claimed.get(t.id) ?? 0), 0) })),
    vehicles: vehicles.map((v) => ({ id: v.id, label: driverVehicleLabel(v) })),
  });
}
