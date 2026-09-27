import { prisma } from './prisma';

export type PlannedDriver = { id: string; name: string; designation: string };

const lineLabel = (line: string) => line.replace(/\s*\(\d+\)\s*$/, '').trim().toLowerCase();

/**
 * Drivers Mechanical named as labour in a group's paired Work Plan entry
 * ("<name> (1)" in Manpower Required). They're on the Driver & Vehicle list,
 * not Workers, so instead of being dispatched they fill into the group's
 * roster automatically, straight from the Work Plan — editing the plan line
 * is how they're added or removed. No wage/OT on these rows: drivers are
 * already paid under the Daily Work Report's PIU Drivers/Operators row.
 * Anyone already added to the group as a worker under the same name is
 * skipped, so they never show twice.
 */
export async function plannedDriversByGroup(
  groups: { id: string; sourceEntry: { manpowerLines: string[] } | null; workers: { worker: { name: string } }[] }[]
): Promise<Map<string, PlannedDriver[]>> {
  const drivers = await prisma.driverVehicle.findMany({ where: { active: true }, orderBy: { order: 'asc' } });
  const byName = new Map(drivers.map((d) => [d.driverName.trim().toLowerCase(), d]));

  const result = new Map<string, PlannedDriver[]>();
  for (const g of groups) {
    const workerNames = new Set(g.workers.map((w) => w.worker.name.trim().toLowerCase()));
    const seen = new Set<string>();
    const list: PlannedDriver[] = [];
    for (const line of g.sourceEntry?.manpowerLines ?? []) {
      const key = lineLabel(line);
      const d = byName.get(key);
      if (!d || workerNames.has(key) || seen.has(key)) continue;
      seen.add(key);
      list.push({ id: d.id, name: d.driverName, designation: d.vehicle ? `Driver/Operator (${d.vehicle})` : 'Driver/Operator' });
    }
    result.set(g.id, list);
  }
  return result;
}
