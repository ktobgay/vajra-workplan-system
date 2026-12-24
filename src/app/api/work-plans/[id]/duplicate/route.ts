import { NextResponse } from 'next/server';
import { halfDayWorkerIds } from '@/lib/dailyAttendance';
import { seedAttendees } from '@/lib/attendeeSeed';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getSodGroupForDate } from '@/lib/sod';
import { canOpenWorkPlan, resolveNodeHeadUserId } from '@/lib/org';
import { flattenEntryItems } from '@/lib/entryItems';

/**
 * Most days the work is unfinished and simply carries into the next day
 * with a few tweaks — this clones a Work Plan (all 4 agenda sections,
 * attendees) and its paired Work Distribution (groups, workers, tools) onto
 * a new date, so the head/SOD only has to edit what actually changed
 * instead of re-typing everything.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = (session.user as any).id;
  if (!(await canOpenWorkPlan({ id: userId, systemRole: (session.user as any).role }))) {
    return NextResponse.json(
      {
        error:
          'Only Admin, Director, or the head of Project Engineer (Project Execution) / Project Coordinator (Documentation & Reporting) can duplicate a Work Plan.',
      },
      { status: 403 }
    );
  }

  const { meetingDate, sodDate, entryIds, itemIds, requisitionIds } = await req.json();
  // Optional: only these agenda entries (and the Work Distribution groups made
  // from them) are carried over. Omitted = everything, as before.
  const keep = Array.isArray(entryIds) ? new Set<string>(entryIds) : null;
  // Optional: of a carried entry's work items, only these. Omitted = all of them.
  const keepItems = Array.isArray(itemIds) ? new Set<string>(itemIds) : null;
  // Optional: of a carried entry's manpower requisitions, only these. Omitted = all.
  const keepReqs = Array.isArray(requisitionIds) ? new Set<string>(requisitionIds) : null;
  if (!meetingDate) return NextResponse.json({ error: 'meetingDate is required' }, { status: 400 });
  const resolvedDate = new Date(meetingDate);

  const source = await prisma.workPlan.findUnique({
    where: { id: params.id },
    include: {
      entries: { orderBy: { order: 'asc' }, include: { items: { orderBy: { order: 'asc' } }, manpowerRequisitions: { orderBy: { order: 'asc' } } } },
      workDistribution: {
        include: {
          groups: {
            orderBy: { order: 'asc' },
            include: {
              workers: { orderBy: { order: 'asc' }, include: { worker: { select: { dailyWage: true, otNormalWage: true, otOddWage: true } } } },
              tools: { orderBy: { order: 'asc' } },
              drivers: { orderBy: { order: 'asc' } },
            },
          },
        },
      },
    },
  });
  if (!source) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const newPlan = await prisma.workPlan.create({
    data: {
      projectName: source.projectName,
      meetingDate: resolvedDate,
      // Start/End Time and Venue are that day's meeting details — left blank
      // on the copy for Admin/Director to fill in fresh.
    },
  });

  // SOD is rotation-based on *today* (whoever is actually duplicating this
  // plan right now), not on the new plan's future work date — same reasoning
  // as the regular create route. sodDate is the browser's local "today".
  const sodLookupDate = sodDate ? new Date(sodDate) : new Date();
  const sodGroup = await getSodGroupForDate(sodLookupDate);
  if (sodGroup && sodGroup.members.length > 0) {
    await prisma.workPlanSod.createMany({
      data: sodGroup.members.map((m) => ({ workPlanId: newPlan.id, userId: m.userId })),
      skipDuplicates: true,
    });
  }

  // Attendees are re-populated fresh from the current active Users list, not
  // copied from the source day — this is a new day's attendance register, so
  // everyone starts back at PRESENT rather than carrying over who was marked
  // absent/on leave yesterday, and anyone hired or deactivated since then is
  // picked up correctly. Same seeding as POST /api/work-plans.
  await seedAttendees(newPlan.id);

  // "Filled by" on the copy is the unit's head (whoever originally filled it
  // for an entry with no unit) — not whoever clicked Duplicate.
  const headCache = new Map<string, string | null>();
  const headOf = async (orgNodeId: string | null) => {
    if (!orgNodeId) return null;
    if (!headCache.has(orgNodeId)) headCache.set(orgNodeId, await resolveNodeHeadUserId(orgNodeId));
    return headCache.get(orgNodeId)!;
  };

  const entryIdMap = new Map<string, string>();
  // Old requisition id → its copy on the new day, so workers dispatched for a
  // requisition stay tagged to it (their own unit's head keeps control of their
  // hours/OT, not the head of the site they're working at).
  const requisitionIdMap = new Map<string, string>();
  // Old work item id → its copy, so a worker stays on the same work item.
  const itemIdMap = new Map<string, string>();
  for (const e of source.entries.filter((x) => !keep || keep.has(x.id))) {
    const items = keepItems && e.items.length > 0 ? e.items.filter((it) => keepItems.has(it.id)) : e.items;
    // Leaving work items out also leaves them out of the entry-level lists.
    const lists = items.length !== e.items.length ? flattenEntryItems(items) : { discussionPoints: e.discussionPoints, manpowerLines: e.manpowerLines };
    const newEntry = await prisma.sectionEntry.create({
      data: {
        workPlanId: newPlan.id,
        section: e.section,
        order: e.order,
        orgNodeId: e.orgNodeId,
        topic: e.topic,
        topicId: e.topicId,
        discussionPoints: lists.discussionPoints,
        manpowerLines: lists.manpowerLines,
        actionResponsible: e.actionResponsible,
        createdByUserId: (await headOf(e.orgNodeId)) ?? e.createdByUserId ?? userId,
      },
    });
    entryIdMap.set(e.id, newEntry.id);
    for (const [i, it] of items.entries()) {
      const copy = await prisma.sectionEntryItem.create({
        data: { entryId: newEntry.id, order: i, text: it.text, manpowerLines: it.manpowerLines, weeklyItemId: it.weeklyItemId },
      });
      itemIdMap.set(it.id, copy.id);
    }
    for (const r of e.manpowerRequisitions.filter((x) => !keepReqs || keepReqs.has(x.id))) {
      const copy = await prisma.manpowerRequisition.create({
        data: {
          sectionEntryId: newEntry.id,
          targetOrgNodeId: r.targetOrgNodeId,
          manpowerTypeId: r.manpowerTypeId,
          driverVehicleId: r.driverVehicleId,
          manpowerLabel: r.manpowerLabel,
          quantity: r.quantity,
          order: r.order,
          purpose: r.purpose,
          createdByUserId: r.createdByUserId,
        },
      });
      requisitionIdMap.set(r.id, copy.id);
    }
  }

  const newDistribution = await prisma.workDistribution.create({
    data: {
      projectName: source.projectName,
      distributionDate: resolvedDate,
      workPlanId: newPlan.id,
    },
  });

  if (source.workDistribution) {
    // A group made from an entry that wasn't chosen stays behind; groups not tied
    // to any entry follow the plan as before.
    const groups = source.workDistribution.groups.filter((g) => !keep || !g.sourceEntryId || entryIdMap.has(g.sourceEntryId));
    for (const g of groups) {
      const newGroup = await prisma.workDistributionGroup.create({
        data: {
          workDistributionId: newDistribution.id,
          order: g.order,
          orgNodeId: g.orgNodeId,
          siteLocation: g.siteLocation,
          drivers: { create: g.drivers.map((d, i) => ({ driverVehicleId: d.driverVehicleId, order: i })) },
          remarks: g.remarks,
          sourceEntryId: g.sourceEntryId ? entryIdMap.get(g.sourceEntryId) || null : null,
          createdByUserId: (await headOf(g.orgNodeId)) ?? g.createdByUserId ?? userId,
        },
      });
      // Ad-hoc moves belong to that one day — only the original plan carries over.
      // A worker on a work item or requisition that was left out stays behind
      // (free to place).
      const plannedWorkers = g.workers.filter(
        (w) =>
          !w.transferFromGroupId &&
          (!w.entryItemId || itemIdMap.has(w.entryItemId)) &&
          (!w.workRequisitionId || requisitionIdMap.has(w.workRequisitionId)) &&
          (!w.requisitionId || requisitionIdMap.has(w.requisitionId))
      );
      if (plannedWorkers.length > 0) {
        const halfDays = await halfDayWorkerIds(newDistribution.distributionDate);
        await prisma.workDistributionWorker.createMany({
          data: plannedWorkers.map((w) => ({
            groupId: newGroup.id,
            workDistributionId: newDistribution.id,
            workerId: w.workerId,
            onLeave: false,
            halfDay: halfDays.has(w.workerId),
            order: w.order,
            requisitionId: w.requisitionId ? requisitionIdMap.get(w.requisitionId) ?? null : null,
            entryItemId: w.entryItemId ? itemIdMap.get(w.entryItemId) ?? null : null,
            workRequisitionId: w.workRequisitionId ? requisitionIdMap.get(w.workRequisitionId) ?? null : null,
            // Pay rates always come from Master Data (as when a worker is added by hand).
            wage: w.worker.dailyWage,
            otNormalWage: w.worker.otNormalWage,
            otOddWage: w.worker.otOddWage,
          })),
        });
      }
      // Carried-over tools become fresh requisitions for the new day — the
      // Store & Procurement head issues them again, nothing is pre-issued.
      // A line for a work item that was left out stays behind.
      const tools = g.tools.filter((t) => !t.entryItemId || itemIdMap.has(t.entryItemId));
      if (tools.length > 0) {
        await prisma.workDistributionGroupTool.createMany({
          data: tools.map((t) => ({
            groupId: newGroup.id,
            toolId: t.toolId,
            entryItemId: t.entryItemId ? itemIdMap.get(t.entryItemId) ?? null : null,
            order: t.order,
            quantityRequested: t.quantityRequested,
            rate: t.rate,
            issued: false,
          })),
        });
      }
    }
  }

  return NextResponse.json(newPlan, { status: 201 });
}
