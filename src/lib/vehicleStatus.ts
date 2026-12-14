import { prisma } from './prisma';

export type VehicleDayStatus = 'DEPLOYED' | 'MAINTENANCE' | 'IDLE';
export type VehicleStatusRow = {
  id: string;
  driverName: string;
  vehicle: string | null;
  numberPlate: string | null;
  status: VehicleDayStatus;
  remarks: string | null;
  // Where it's deployed (site names), when deployed.
  sites: string[];
};

/**
 * Every active vehicle in Master Data's Drivers & Vehicles (entries with a
 * vehicle or number plate — a driver with neither isn't a vehicle) and its
 * state on this roster's day: Deployed if assigned to any group, Under
 * maintenance if Mechanical marked it, otherwise Idle. Maintenance wins over
 * deployed (a vehicle sent to the workshop isn't out on site).
 */
export async function vehicleStatusList(workDistributionId: string): Promise<VehicleStatusRow[]> {
  const [vehicles, groupDrivers, marks] = await Promise.all([
    prisma.driverVehicle.findMany({
      where: { active: true, OR: [{ vehicle: { not: null } }, { vehicleNumberPlate: { not: null } }] },
      orderBy: [{ order: 'asc' }, { driverName: 'asc' }],
    }),
    prisma.workDistributionGroupDriver.findMany({
      where: { group: { workDistributionId } },
      select: {
        driverVehicleId: true,
        group: { select: { siteLocation: true, sourceEntry: { select: { topic: true, linkedTopic: { select: { name: true } } } } } },
      },
    }),
    prisma.workDistributionVehicleStatus.findMany({ where: { workDistributionId } }),
  ]);
  const sitesOf = new Map<string, string[]>();
  for (const gd of groupDrivers) {
    const site = gd.group.sourceEntry ? gd.group.sourceEntry.linkedTopic?.name ?? gd.group.sourceEntry.topic ?? '' : gd.group.siteLocation;
    const list = sitesOf.get(gd.driverVehicleId) ?? [];
    if (site && !list.includes(site)) list.push(site);
    sitesOf.set(gd.driverVehicleId, list);
  }
  const markOf = new Map(marks.map((m) => [m.driverVehicleId, m]));
  return vehicles
    .filter((v) => (v.vehicle ?? '').trim() || (v.vehicleNumberPlate ?? '').trim())
    .map((v) => {
      const mark = markOf.get(v.id);
      const deployed = sitesOf.has(v.id);
      return {
        id: v.id,
        driverName: v.driverName,
        vehicle: v.vehicle,
        numberPlate: v.vehicleNumberPlate,
        status: mark ? 'MAINTENANCE' : deployed ? 'DEPLOYED' : 'IDLE',
        remarks: mark?.remarks ?? null,
        sites: sitesOf.get(v.id) ?? [],
      };
    });
}
