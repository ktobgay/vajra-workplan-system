import { prisma } from './prisma';
import { STANDING_ASSIGNMENT_GROUPS } from './standingWorkAssignments';
import { plannedDriversByGroup } from './plannedDrivers';
import { workDescriptionWithPurposes } from './requisitionPurpose';
import { unavailableForDate } from './dailyAttendance';
import { isOnLongLeave } from './longLeave';

/** A Work Distribution shaped for the roster PDF, or null if it doesn't exist. */
export async function getWorkDistributionForPdf(id: string) {
  const dist = await prisma.workDistribution.findUnique({
    where: { id },
    include: {
      compiledBy: true,
      groups: {
        orderBy: { order: 'asc' },
        include: {
          orgNode: { select: { name: true } },
          drivers: { orderBy: { order: 'asc' }, include: { driverVehicle: true } },
          workers: { orderBy: { order: 'asc' }, include: { worker: true } },
          tools: { orderBy: { order: 'asc' }, include: { tool: true } },
          sourceEntry: {
            select: {
              topic: true,
              topicId: true,
              linkedTopic: { select: { name: true } },
              discussionPoints: true,
              manpowerLines: true,
              orgNode: { select: { name: true } },
              // Manpower requisitions only — a Driver & Vehicle request's
              // "For" is auto-text about the driver, not the work.
              manpowerRequisitions: { where: { driverVehicleId: null }, orderBy: { order: 'asc' }, select: { purpose: true } },
            },
          },
        },
      },
    },
  });
  if (!dist) return null;
  const planned = await plannedDriversByGroup(dist.groups);

  // Site location, remarks & unit/section always reflect the current Agenda 2
  // entry. Work Description is its work items plus the reason ("For") of any
  // requisition that isn't already one of them. Drivers Mechanical named as
  // labour in the Work Plan print as rows of their group, after its
  // dispatched workers (see plannedDriversByGroup).
  const groups = dist.groups.map((g) => {
    const liveTopic = g.sourceEntry ? g.sourceEntry.linkedTopic?.name ?? g.sourceEntry.topic ?? '' : null;
    return {
      ...g,
      orgNode: g.sourceEntry?.orgNode || g.orgNode,
      siteLocation: g.sourceEntry ? liveTopic || '' : g.siteLocation,
      remarks: g.sourceEntry
        ? workDescriptionWithPurposes(g.sourceEntry.discussionPoints, g.sourceEntry.manpowerRequisitions.map((r) => r.purpose))
        : g.remarks,
      topicId: g.sourceEntry?.topicId ?? null,
      workers: [
        ...g.workers
          .filter((w) => (w.share > 0 || (w.otHours ?? 0) > 0) && w.transferStatus !== 'PENDING')
          .map((w) => ({ ...w, worker: { ...w.worker, onLongLeave: isOnLongLeave(w.worker, dist.distributionDate) } })),
        ...(planned.get(g.id) ?? []).map((d) => ({
          onLeave: false,
          worker: { name: d.name, designation: d.designation, dietPreference: null, onLongLeave: false },
        })),
      ],
    };
  });

  // Every worker in Master Data should show up on the roster even if they
  // weren't dispatched to a group today — trailing "Not yet assigned" rows.
  const assignedWorkerIds = new Set(dist.groups.flatMap((g) => g.workers.filter((w) => w.share > 0).map((w) => w.workerId)));
  // Anyone the SOD marked Absent/Leave that morning prints like long leave (red, last).
  const { workerIds: absentIds } = await unavailableForDate(new Date(dist.distributionDate.toISOString().slice(0, 10)));
  const allWorkers = (await prisma.worker.findMany({ where: { active: true }, orderBy: [{ orgNodeId: 'asc' }, { order: 'asc' }] })).map((w) =>
    absentIds.has(w.id) ? { ...w, onLongLeave: true } : { ...w, onLongLeave: isOnLongLeave(w, dist.distributionDate) }
  );

  // Standing-duty workers (kitchen, drivers, VCSC-1 transfer, RV-JV project…)
  // get their own fixed block instead of showing up as generic "Not yet
  // assigned" rows — resolved by name against Master Data, skipped if
  // they're actually dispatched to a real group today (that takes
  // precedence over the standing default).
  const allWorkersByName = new Map(allWorkers.map((w) => [w.name, w]));
  const standingAssignments = STANDING_ASSIGNMENT_GROUPS.map((group) => ({
    group,
    workers: group.workerNames
      .map((name) => allWorkersByName.get(name))
      .filter((w): w is (typeof allWorkers)[number] => !!w && !assignedWorkerIds.has(w.id)),
  }));
  const standingWorkerIds = new Set(standingAssignments.flatMap((sa) => sa.workers.map((w) => w.id)));

  // Every unassigned worker, split into two trailing blocks: regular
  // workers, then everyone on long-term leave always last.
  const baseUnassigned = allWorkers.filter((w) => !assignedWorkerIds.has(w.id) && !standingWorkerIds.has(w.id));

  return {
    ...dist,
    groups,
    unassignedWorkers: baseUnassigned.filter((w) => !w.onLongLeave),
    unassignedLongLeaveWorkers: baseUnassigned.filter((w) => w.onLongLeave),
    standingAssignments,
  };
}
