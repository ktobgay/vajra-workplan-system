import { NextResponse } from 'next/server';
import { backfillMissingWages } from '@/lib/backfillWages';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { hasWorkDone } from '@/lib/workDone';
import { getDriverOwnerNode, getNodesUserCanFill } from '@/lib/org';
import { groupsVisibleToHead } from '@/lib/workDistributionVisibility';
import { plannedDriversByGroup } from '@/lib/plannedDrivers';
import { ensureGroupsForPlanEntries } from '@/lib/distributionGroupSync';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // Blank pay rates on roster rows are taken from Master Data.
  await backfillMissingWages();

  await ensureGroupsForPlanEntries(params.id);

  const row = await prisma.workDistribution.findUnique({
    where: { id: params.id },
    include: {
      compiledBy: { select: { id: true, name: true, designation: true } },
      workPlan: { select: { id: true, meetingDate: true } },
      groups: {
        orderBy: { order: 'asc' },
        include: {
          orgNode: true,
          drivers: { orderBy: { order: 'asc' }, include: { driverVehicle: true } },
          createdBy: { select: { id: true, name: true, designation: true } },
          workers: {
            orderBy: { order: 'asc' },
            include: { worker: true, requisition: { select: { targetOrgNodeId: true, targetOrgNode: { select: { name: true } } } } },
          },
          tools: { orderBy: { order: 'asc' }, include: { tool: true } },
          sourceEntry: {
            select: {
              id: true,
              manpowerLines: true,
              items: { orderBy: { order: 'asc' }, select: { id: true, text: true, manpowerLines: true } },
              topic: true,
              topicId: true,
              linkedTopic: { select: { name: true } },
              discussionPoints: true,
              orgNode: true,
              manpowerRequisitions: {
                orderBy: { order: 'asc' },
                select: { id: true, driverVehicleId: true, manpowerLabel: true, quantity: true, purpose: true, targetOrgNode: { select: { name: true } } },
              },
            },
          },
        },
      },
      generalAdminCosts: {
        orderBy: { order: 'asc' },
        include: { createdBy: { select: { id: true, name: true } } },
      },
      inventoryExpenseEntries: true,
      capitalExpenditureMaterials: {
        orderBy: { order: 'asc' },
        include: { createdBy: { select: { id: true, name: true } } },
      },
    },
  });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Site location, remarks & unit/section always reflect the *current* Agenda
  // 2 entry — no manual re-sync needed, same as how the manpower checklist
  // already reads sourceEntry.manpowerLines live instead of a stored
  // snapshot. Reassigning an entry's unit in the Work Plan should move its
  // paired group along with it.
  const liveGroups = row.groups.map((g) => {
    const orgNode = g.sourceEntry?.orgNode || g.orgNode;
    // linkedTopic's current name wins over the (possibly stale/null) plain
    // topic text — same live-derive as the Work Plan entry itself.
    const liveTopic = g.sourceEntry ? g.sourceEntry.linkedTopic?.name ?? g.sourceEntry.topic ?? '' : null;
    return {
      ...g,
      orgNode,
      orgNodeId: orgNode.id,
      siteLocation: g.sourceEntry ? liveTopic || '' : g.siteLocation,
      remarks: g.sourceEntry ? g.sourceEntry.discussionPoints : g.remarks,
      driverVehicles: g.drivers.map((d) => ({ ...d.driverVehicle, remarks: d.remarks })),
      // A non-Mechanical unit's Driver & Vehicle requests to Mechanical — each
      // pending until its driver is in driverVehicles (i.e. Mechanical assigned it).
      driverRequests: (g.sourceEntry?.manpowerRequisitions ?? []).filter((r) => r.driverVehicleId),
    };
  });

  // Where every worker sits today, company-wide — lets the add-worker picker
  // say "already at X" even for groups this user can't see.
  const workerAssignments: Record<string, { siteLocation: string; orgNodeName: string }> = {};
  for (const g of liveGroups) {
    for (const w of g.workers) {
      if (w.share > 0) workerAssignments[w.workerId] = { siteLocation: g.siteLocation, orgNodeName: g.orgNode.name };
    }
  }

  // Day-end "Send to…" can target any group of the day — including other
  // units' groups this user can't otherwise see.
  const groupLabel = new Map(liveGroups.map((g) => [g.id, `${g.siteLocation || 'No site'} — ${g.orgNode.name}`]));
  const transferTargets = liveGroups.map((g) => ({ id: g.id, label: groupLabel.get(g.id)! }));

  const role = (session.user as any).role;
  let groups = liveGroups.map((g) => ({
    ...g,
    dispatchedOnly: false,
    workers: g.workers.map((w) => ({
      ...w,
      transferFromLabel: w.transferFromGroupId ? groupLabel.get(w.transferFromGroupId) ?? null : null,
      // Where this planned row's share went — shown to the sender even though
      // the receiving group may belong to a unit they can't otherwise see.
      sentTo: liveGroups.flatMap((og) =>
        og.workers
          .filter((ow) => ow.transferFromGroupId === g.id && ow.workerId === w.workerId)
          .map((ow) => ({ label: groupLabel.get(og.id)!, share: ow.share, status: ow.transferStatus }))
      ),
    })),
  }));
  if (!(await can(session?.user as any, 'workDistributionManage', isAdminOrDirectorRole(role)))) {
    const myNodeIds = new Set((await getNodesUserCanFill((session.user as any).id, role)).map((n) => n.id));
    groups = groupsVisibleToHead(groups, myNodeIds);
  }

  const planned = await plannedDriversByGroup(liveGroups);
  const withPlannedDrivers = groups.map((g) => ({ ...g, plannedDrivers: g.dispatchedOnly ? [] : planned.get(g.id) ?? [] }));

  const driverOwner = await getDriverOwnerNode();
  // Vehicles Mechanical marked under maintenance for this day — not offered in the Driver & Vehicle picker.
  const maintenanceDriverIds = (
    await prisma.workDistributionVehicleStatus.findMany({ where: { workDistributionId: params.id }, select: { driverVehicleId: true } })
  ).map((m) => m.driverVehicleId);
  return NextResponse.json({
    ...row,
    groups: withPlannedDrivers,
    workerAssignments,
    transferTargets,
    driverOwnerNodeId: driverOwner?.id ?? null,
    maintenanceDriverIds,
  });
}

async function canEditHeader(session: any, row: { compiledByUserId: string | null }) {
  const role = session?.user?.role;
  const userId = session?.user?.id;
  return (await can(session?.user as any, 'workDistributionManage', isAdminOrDirectorRole(role))) || row.compiledByUserId === userId;
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (row.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'This roster is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
  }
  if (!(await canEditHeader(session, row))) {
    return NextResponse.json({ error: 'Only Admin or Director can edit this roster\'s details.' }, { status: 403 });
  }

  const body = await req.json();
  const allowed = ['projectName', 'compiledByUserId'];
  const data: Record<string, any> = {};
  for (const key of allowed) if (body[key] !== undefined) data[key] = body[key];
  if (body.distributionDate) data.distributionDate = new Date(body.distributionDate);

  const updated = await prisma.workDistribution.update({ where: { id: params.id }, data });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session || (!(await can(session?.user as any, 'workDistributionManage', isAdminOrDirectorRole(role))))) {
    return NextResponse.json({ error: 'Only Admin or Director can delete a Work Distribution.' }, { status: 403 });
  }
  if (await hasWorkDone({ group: { workDistributionId: params.id } })) {
    return NextResponse.json({ error: 'Work done is measured on this day. Delete those measurements first.' }, { status: 409 });
  }
  await prisma.workDistribution.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
