import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getDriverOwnerNode } from '@/lib/org';
import { driverVehicleLabel } from '@/lib/driverVehicle';

/** Active drivers & vehicles plus the unit that owns them, for the Work Plan's manpower pickers. */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const [orgNode, rows] = await Promise.all([
    getDriverOwnerNode(),
    prisma.driverVehicle.findMany({ where: { active: true }, orderBy: { order: 'asc' } }),
  ]);
  return NextResponse.json({ orgNode, drivers: rows.map((d) => ({ id: d.id, label: driverVehicleLabel(d) })) });
}
