import { prisma } from '@/lib/prisma';
import type { FeatureKey } from '@/lib/features';
import {
  canManageDriverVehicleMasterDataNormally,
  canManageProjectsAndTopicsNormally,
  canManageStoreProcurementMasterDataNormally,
  canOpenWorkPlanNormally,
  isMechanicalHeadStrictNormally,
  isRealMechanicalHead,
  isStoreProcurementHeadStrictNormally,
} from '@/lib/org';
import { canUseSafetyStoreNormally } from '@/lib/safetyStore';
import { canManageBoqNormally, canSeeWorkDoneNormally } from '@/lib/workDone';
import { headOf, MR_PREPARER_NODE, MR_VERIFIER_NODE } from '@/lib/musterRoll';

/**
 * What each feature would be for this person with no Allow/Block — the same
 * rules the pages use. Shown in Access Control next to each switch.
 */
export async function normalAccess(user: { id: string; systemRole: string }): Promise<Record<FeatureKey, boolean>> {
  const admin = user.systemRole === 'ADMIN';
  const adminOrDirector = admin || user.systemRole === 'DIRECTOR';
  const [store, mech, realMech, tools, drivers, projects, headsAny, preparer, verifier, planner, safety, workDone, boq] = await Promise.all([
    isStoreProcurementHeadStrictNormally(user),
    isMechanicalHeadStrictNormally(user),
    isRealMechanicalHead(user),
    canManageStoreProcurementMasterDataNormally(user),
    canManageDriverVehicleMasterDataNormally(user),
    canManageProjectsAndTopicsNormally(user),
    prisma.orgNode.count({ where: { heads: { some: { userId: user.id } } } }),
    headOf(MR_PREPARER_NODE),
    headOf(MR_VERIFIER_NODE),
    canOpenWorkPlanNormally(user),
    canUseSafetyStoreNormally(user),
    canSeeWorkDoneNormally(user),
    canManageBoqNormally(user),
  ]);
  return {
    workPlan: true,
    weeklyPlan: true,
    weeklyPlanManage: planner,
    workDistribution: true,
    workReport: true,
    dailyAttendance: true,
    manpowerRequisitions: true,
    reservations: true,
    materialRequests: true,
    workDone,
    store,
    safetyStore: safety,
    vehicleEngagement: mech,
    dashboard: adminOrDirector || headsAny > 0,
    musterRoll: adminOrDirector || preparer === user.id || verifier === user.id,
    masterData: adminOrDirector || tools || realMech || safety,
    orgChart: admin,
    users: admin,
    attendanceLog: admin,
    branding: admin,
    accountsImprest: admin,
    workPlanManage: adminOrDirector,
    workDistributionManage: adminOrDirector,
    inventoryExpense: admin,
    attendanceCards: adminOrDirector,
    leaveFinal: adminOrDirector,
    leaveViewAll: adminOrDirector,
    joiningDates: adminOrDirector || headsAny > 0,
    masterWorkers: adminOrDirector,
    masterDrivers: drivers,
    masterTools: tools,
    masterProjects: projects,
    boqManage: boq,
    employeeSync: adminOrDirector,
    personalDetails: adminOrDirector,
    orgEdit: adminOrDirector,
  };
}
