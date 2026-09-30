import { prisma } from './prisma';
import { getDriverOwnerNode } from './org';
import { driverVehicleLabel } from './driverVehicle';

type GroupForDriver = {
  id: string;
  orgNodeId: string; // live — the source entry's current unit
  sourceEntryId: string | null;
  siteLocation: string;
};

type Failure = { error: string; status: number } | null;

/**
 * Adds a Driver & Vehicle to a Work Distribution group (a group can hold
 * several — the driving/operating role; a driver doing labour is dispatched
 * as a worker instead). Mechanical owns the Driver & Vehicle list, so its own
 * groups take the choice directly; any other unit's choice becomes a
 * requisition to Mechanical's head (one per driver), and only lands in the
 * group once they assign it (see manpower-requisitions/[id]/fulfill).
 */
export async function addGroupDriver(group: GroupForDriver, driverVehicleId: string, userId: string): Promise<Failure> {
  const owner = await getDriverOwnerNode();
  if (!owner) return { error: 'No Mechanical unit found to take driver & vehicle requests.', status: 400 };

  const dv = await prisma.driverVehicle.findUnique({ where: { id: driverVehicleId } });
  if (!dv || !dv.active) return { error: 'That driver & vehicle is not available.', status: 400 };

  if (group.orgNodeId === owner.id) {
    const count = await prisma.workDistributionGroupDriver.count({ where: { groupId: group.id } });
    await prisma.workDistributionGroupDriver.upsert({
      where: { groupId_driverVehicleId: { groupId: group.id, driverVehicleId } },
      create: { groupId: group.id, driverVehicleId, order: count },
      update: {},
    });
    return null;
  }

  if (!group.sourceEntryId) {
    return { error: "This group isn't linked to a Work Plan entry, so it can't request from Mechanical.", status: 400 };
  }
  const existing = await prisma.manpowerRequisition.findFirst({ where: { sectionEntryId: group.sourceEntryId, driverVehicleId } });
  if (existing) return null;

  const count = await prisma.manpowerRequisition.count({ where: { sectionEntryId: group.sourceEntryId } });
  await prisma.manpowerRequisition.create({
    data: {
      sectionEntryId: group.sourceEntryId,
      targetOrgNodeId: owner.id,
      driverVehicleId,
      manpowerLabel: driverVehicleLabel(dv),
      quantity: 1,
      purpose: `Driving / operating at ${group.siteLocation || 'this site'}`,
      createdByUserId: userId,
      order: count,
    },
  });
  return null;
}

/** Removes one Driver & Vehicle from a group, or cancels its still-pending request. */
export async function removeGroupDriver(group: GroupForDriver, driverVehicleId: string): Promise<Failure> {
  const owner = await getDriverOwnerNode();
  if (owner && group.orgNodeId === owner.id) {
    await prisma.workDistributionGroupDriver.deleteMany({ where: { groupId: group.id, driverVehicleId } });
    return null;
  }

  const assigned = await prisma.workDistributionGroupDriver.findUnique({
    where: { groupId_driverVehicleId: { groupId: group.id, driverVehicleId } },
    include: { driverVehicle: true },
  });
  if (assigned) {
    return {
      error: `${owner?.name ?? 'Mechanical'} has already assigned ${driverVehicleLabel(assigned.driverVehicle)} — ask their head to un-assign it before removing it.`,
      status: 409,
    };
  }
  if (group.sourceEntryId) {
    await prisma.manpowerRequisition.deleteMany({ where: { sectionEntryId: group.sourceEntryId, driverVehicleId } });
  }
  return null;
}
