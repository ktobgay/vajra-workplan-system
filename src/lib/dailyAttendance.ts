import { prisma } from '@/lib/prisma';

/** Parses "YYYY-MM-DD" into that calendar day's UTC midnight (how dates are stored app-wide); null if malformed. */
export function parseAttendanceDate(s: string | null | undefined): Date | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Ids of workers and drivers marked Absent or on Leave on that day — they can't be dispatched. */
export async function unavailableForDate(date: Date) {
  const rows = await prisma.dailyAttendance.findMany({
    where: { date, status: { in: ['ABSENT', 'LEAVE'] } },
    select: { workerId: true, driverVehicleId: true },
  });
  return {
    workerIds: new Set(rows.map((r) => r.workerId).filter((x): x is string => !!x)),
    driverIds: new Set(rows.map((r) => r.driverVehicleId).filter((x): x is string => !!x)),
  };
}
