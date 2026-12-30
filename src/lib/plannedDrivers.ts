import { prisma } from './prisma';
import { REGULAR_DAY_HOURS } from './otWages';

export type PlannedDriver = {
  id: string; // DriverVehicle id
  name: string;
  designation: string;
  // Day-end pay — same shape the worker pay rules use (see workerPay):
  // daily wage × hours ÷ 8 + OT hours at the driver's own OT rates.
  hours: number;
  otHours: number | null;
  /** Of otHours, the Odd OT hours (null = automatic split). */
  otOddHours: number | null;
  wage: number | null;
  otNormalWage: number | null;
  otOddWage: number | null;
};

const lineLabel = (line: string) => line.replace(/\s*\(\d+\)\s*$/, '').trim().toLowerCase();

/**
 * Drivers Mechanical named as labour in a group's paired Work Plan entry
 * ("<name> (1)" in Manpower Required). They're on the Driver & Vehicle list,
 * not Workers, so instead of being dispatched they fill into the group's
 * roster automatically, straight from the Work Plan — editing the plan line
 * is how they're added or removed. At day-end their Regular Hours and OT Hrs
 * are entered like a worker's (WorkDistributionDriverDay; 8 h and no OT until
 * someone changes it) and they're costed in that group's Manpower Expense,
 * so the Daily Work Report's PIU Drivers/Operators row leaves them out.
 * Anyone already added to the group as a worker under the same name is
 * skipped, so they never show twice.
 */
export async function plannedDriversByGroup(
  groups: { id: string; sourceEntry: { manpowerLines: string[] } | null; workers: { worker: { name: string } }[] }[]
): Promise<Map<string, PlannedDriver[]>> {
  const [drivers, days] = await Promise.all([
    prisma.driverVehicle.findMany({ where: { active: true }, orderBy: { order: 'asc' } }),
    groups.length > 0
      ? prisma.workDistributionDriverDay.findMany({ where: { groupId: { in: groups.map((g) => g.id) } } })
      : Promise.resolve([]),
  ]);
  const byName = new Map(drivers.map((d) => [d.driverName.trim().toLowerCase(), d]));
  const dayOf = new Map(days.map((d) => [`${d.groupId}|${d.driverVehicleId}`, d]));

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
      const day = dayOf.get(`${g.id}|${d.id}`);
      list.push({
        id: d.id,
        name: d.driverName,
        designation: d.vehicle ? `Driver/Operator (${d.vehicle})` : 'Driver/Operator',
        hours: day?.hours ?? REGULAR_DAY_HOURS,
        otHours: day?.otHours ?? null,
        otOddHours: day?.otOddHours ?? null,
        wage: d.dailyWage,
        otNormalWage: d.otNormalWage,
        otOddWage: d.otOddWage,
      });
    }
    result.set(g.id, list);
  }
  return result;
}

/** A planned driver in the shape the worker pay rules (workerPay) expect. */
export function driverAsPayRow(d: PlannedDriver) {
  return {
    onLeave: false,
    wage: d.wage,
    otNormalWage: d.otNormalWage,
    otOddWage: d.otOddWage,
    otHours: d.otHours,
    otOddHours: d.otOddHours,
    halfDay: false,
    share: d.hours / REGULAR_DAY_HOURS,
    transferStatus: null as string | null,
    worker: { name: d.name, designation: d.designation },
  };
}
