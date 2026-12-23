import { prisma } from './prisma';
import { STANDING_ASSIGNMENT_GROUPS } from './standingWorkAssignments';
import { plannedDriversByGroup } from './plannedDrivers';
import { workDescriptionWithPurposes } from './requisitionPurpose';
import { AWAY_STATUSES } from './dailyAttendance';
import { isOnLongLeave } from './longLeave';
import { vehicleStatusList } from './vehicleStatus';
import { groupWorkOptions, workerWorkKey } from './workOptions';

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
          createdBy: { select: { name: true } },
          sourceEntry: {
            select: {
              createdBy: { select: { name: true } },
              topic: true,
              topicId: true,
              linkedTopic: { select: { name: true } },
              discussionPoints: true,
              manpowerLines: true,
              items: { orderBy: { order: 'asc' }, select: { id: true, text: true, manpowerLines: true } },
              orgNode: { select: { name: true } },
              // Manpower requisitions only — a Driver & Vehicle request's
              // "For" is auto-text about the driver, not the work.
              manpowerRequisitions: {
                where: { driverVehicleId: null },
                orderBy: { order: 'asc' },
                select: { id: true, purpose: true, manpowerLabel: true, quantity: true, targetOrgNode: { select: { name: true } } },
              },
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
    const work = groupWorkOptions(g.sourceEntry?.items ?? [], g.sourceEntry?.manpowerRequisitions ?? []);
    const liveTopic = g.sourceEntry ? g.sourceEntry.linkedTopic?.name ?? g.sourceEntry.topic ?? '' : null;
    return {
      ...g,
      orgNode: g.sourceEntry?.orgNode || g.orgNode,
      siteLocation: g.sourceEntry ? liveTopic || '' : g.siteLocation,
      remarks: g.sourceEntry
        ? workDescriptionWithPurposes(g.sourceEntry.discussionPoints, g.sourceEntry.manpowerRequisitions.map((r) => r.purpose))
        : g.remarks,
      topicId: g.sourceEntry?.topicId ?? null,
      // Workers print under the work (item or requisition) they're on.
      workOptions: work.options.map((o) => ({ key: o.key, label: o.label })),
      // Who to contact at the site: the head who wrote this Work Plan entry.
      contact: g.sourceEntry?.createdBy?.name ?? g.createdBy?.name ?? null,
      workers: [
        ...g.workers
          // On leave → listed in the separate "On Leave" table instead.
          .filter((w) => (w.share > 0 || (w.otHours ?? 0) > 0) && w.transferStatus !== 'PENDING' && !w.onLeave)
          .map((w) => ({
            ...w,
            workKey: workerWorkKey(w, work.options, work.reqToKey),
            worker: { ...w.worker, onLongLeave: isOnLongLeave(w.worker, dist.distributionDate) },
          })),
        ...(planned.get(g.id) ?? []).map((d) => ({
          onLeave: false,
          workKey: '',
          worker: { name: d.name, designation: d.designation, dietPreference: null, onLongLeave: false },
        })),
      ],
    };
  });

  // Every worker in Master Data should show up on the roster even if they
  // weren't dispatched to a group today — trailing "Not yet assigned" rows.
  const assignedWorkerIds = new Set(dist.groups.flatMap((g) => g.workers.filter((w) => w.share > 0).map((w) => w.workerId)));
  // Away that day per Daily Attendance (Leave / Tour), or on long leave in
  // Master Data — these print in the separate "On Leave" table.
  const day = new Date(dist.distributionDate.toISOString().slice(0, 10));
  const awayRows = await prisma.dailyAttendance.findMany({
    where: { date: day, workerId: { not: null }, status: { in: AWAY_STATUSES as any } },
    select: { workerId: true, status: true },
  });
  const awayStatus = new Map(awayRows.map((r) => [r.workerId!, r.status as string]));
  const fmtDay = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
  const leaveReason = (w: { id: string; onLongLeave: boolean; longLeaveFrom: Date | null; longLeaveTo: Date | null }) => {
    const st = awayStatus.get(w.id);
    if (st === 'ON_TOUR') return 'Tour';
    if (st) return 'Leave';
    if (isOnLongLeave(w, dist.distributionDate)) {
      if (w.onLongLeave || !w.longLeaveFrom) return 'Long leave';
      return `Long leave (${fmtDay(w.longLeaveFrom)} – ${w.longLeaveTo ? fmtDay(w.longLeaveTo) : 'open'})`;
    }
    return null;
  };
  const allWorkers = (await prisma.worker.findMany({ where: { active: true }, orderBy: [{ orgNodeId: 'asc' }, { order: 'asc' }] })).map((w) => {
    const reason = leaveReason(w);
    return { ...w, onLongLeave: !!reason, leaveReason: reason };
  });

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

  // Not dispatched anywhere today (and not on a standing duty).
  const baseUnassigned = allWorkers.filter((w) => !assignedWorkerIds.has(w.id) && !standingWorkerIds.has(w.id));

  // On Leave table: unassigned workers who are away, plus anyone a head
  // marked on leave inside a group (with the site they were meant for).
  const byId = new Map(allWorkers.map((w) => [w.id, w]));
  const leaveInGroups = dist.groups.flatMap((g) =>
    g.workers
      .filter((w) => w.onLeave && w.transferStatus !== 'PENDING')
      .map((w) => {
        const live = byId.get(w.workerId);
        return {
          ...w.worker,
          onLongLeave: true,
          leaveReason: live?.leaveReason ?? 'Leave',
          site: groups.find((x) => x.id === g.id)?.siteLocation ?? '',
        };
      })
  );
  const leaveSeen = new Set<string>();
  const leaveWorkers = [
    ...baseUnassigned.filter((w) => w.onLongLeave).map((w) => ({ ...w, site: '' })),
    ...leaveInGroups,
  ].filter((w) => (leaveSeen.has(w.id) ? false : (leaveSeen.add(w.id), true)));

  const vehicles = await vehicleStatusList(id);

  return {
    ...dist,
    groups,
    vehiclesMaintenance: vehicles.filter((v) => v.status === 'MAINTENANCE'),
    vehiclesTour: vehicles.filter((v) => v.status === 'TOUR'),
    vehiclesIdle: vehicles.filter((v) => v.status === 'IDLE'),
    unassignedWorkers: baseUnassigned.filter((w) => !w.onLongLeave),
    leaveWorkers,
    standingAssignments,
  };
}
