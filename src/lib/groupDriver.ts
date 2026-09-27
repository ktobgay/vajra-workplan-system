import { prisma } from './prisma';
import { getDriverOwnerNode } from './org';
import { driverVehicleLabel } from './driverVehicle';

type GroupForDriver = {
  id: string;
  orgNodeId: string; // live — the source entry's current unit
  sourceEntryId: string | null;
  siteLocation: string;
  driverVehicleId: string | null;
};

/**
 * Sets what a Work Distribution group wants as its Driver & Vehicle (the
 * driving/operating role — a driver doing labour is dispatched as a worker
 * instead). Mechanical owns the Driver & Vehicle list, so its own groups take
 * the choice directly; any other unit's choice becomes a requisition to
 * Mechanical's head, and only lands in the group once they assign it (see
 * manpower-requisitions/[id]/fulfill). `null` clears the choice / cancels a
 * pending request.
 */
export async function setGroupDriver(
  group: GroupForDriver,
  driverVehicleId: string | null,
  userId: string
): Promise<{ error: string; status: number } | null> {
  const owner = await getDriverOwnerNode();
  if (!owner) return { error: 'No Mechanical unit found to take driver & vehicle requests.', status: 400 };

  if (driverVehicleId) {
    const dv = await prisma.driverVehicle.findUnique({ where: { id: driverVehicleId } });
    if (!dv || !dv.active) return { error: 'That driver & vehicle is not available.', status: 400 };
  }

  if (group.orgNodeId === owner.id) {
    await prisma.workDistributionGroup.update({ where: { id: group.id }, data: { driverVehicleId } });
    return null;
  }

  const existing = group.sourceEntryId
    ? await prisma.manpowerRequisition.findFirst({ where: { sectionEntryId: group.sourceEntryId, driverVehicleId: { not: null } } })
    : null;
  if (existing && existing.driverVehicleId === driverVehicleId) return null;
  if (existing && existing.driverVehicleId === group.driverVehicleId) {
    return {
      error: `${owner.name} has already assigned ${existing.manpowerLabel} — ask their head to un-assign it before changing it.`,
      status: 409,
    };
  }

  if (existing) await prisma.manpowerRequisition.delete({ where: { id: existing.id } });
  // A driver set directly before requests existed would block the assignment.
  if (group.driverVehicleId) await prisma.workDistributionGroup.update({ where: { id: group.id }, data: { driverVehicleId: null } });
  if (!driverVehicleId) return null;

  if (!group.sourceEntryId) {
    return { error: "This group isn't linked to a Work Plan entry, so it can't request from Mechanical.", status: 400 };
  }
  const dv = (await prisma.driverVehicle.findUnique({ where: { id: driverVehicleId } }))!;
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
