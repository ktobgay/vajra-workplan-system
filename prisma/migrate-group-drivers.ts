// One-off, idempotent: copies each group's legacy single driverVehicleId into
// the new work_distribution_group_drivers list, then clears the old column.
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const legacy = await prisma.workDistributionGroup.findMany({
    where: { driverVehicleId: { not: null } },
    select: { id: true, driverVehicleId: true },
  });
  for (const g of legacy) {
    await prisma.workDistributionGroupDriver.upsert({
      where: { groupId_driverVehicleId: { groupId: g.id, driverVehicleId: g.driverVehicleId! } },
      create: { groupId: g.id, driverVehicleId: g.driverVehicleId!, order: 0 },
      update: {},
    });
    await prisma.workDistributionGroup.update({ where: { id: g.id }, data: { driverVehicleId: null } });
  }
  // Old OT was a count of 5-hour turns; OT is now entered in hours.
  const ot = await prisma.workDistributionWorker.findMany({ where: { otCount: { gt: 0 }, otHours: null }, select: { id: true, otCount: true } });
  for (const w of ot) {
    await prisma.workDistributionWorker.update({ where: { id: w.id }, data: { otHours: w.otCount! * 5, otCount: 0 } });
  }
  console.log(`Converted ${ot.length} OT count(s) to hours.`);
  console.log(`Migrated ${legacy.length} group driver(s).`);
}

main().finally(() => prisma.$disconnect());
