import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canUserFillNode, getDriverOwnerNode } from '@/lib/org';
import { DRIVER_OWNER_UNIT_NAME, driverVehicleLabel } from '@/lib/driverVehicle';

const ENTRY_SELECT = {
  id: true,
  topic: true,
  linkedTopic: { select: { name: true } },
  orgNodeId: true,
  orgNode: { select: { id: true, name: true } },
  workPlan: { select: { id: true, meetingDate: true, status: true } },
} as const;

/**
 * Every Manpower Requisition, company-wide — same "one list, everyone sees
 * it" pattern as /api/tool-checkouts. The client splits it into "requests
 * addressed to my unit(s)" vs "my own outgoing requests" using the org tree
 * it already has, rather than the server filtering by role.
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rows = await prisma.manpowerRequisition.findMany({
    orderBy: { createdAt: 'desc' },
    include: {
      sectionEntry: { select: ENTRY_SELECT },
      targetOrgNode: { select: { id: true, name: true } },
      manpowerType: { select: { id: true, label: true, active: true } },
      createdBy: { select: { id: true, name: true, designation: true } },
      fulfillments: {
        include: { worker: { select: { id: true, name: true, designation: true } } },
        orderBy: { order: 'asc' },
      },
    },
  });

  // "Fulfilled" is read live off the requesting unit's actual Work
  // Distribution roster (how many workers of the requisitioned designation
  // are really in the group today), not just rows explicitly tagged with
  // this requisitionId — duplicating a Work Plan carries a group's workers
  // over without preserving that tag (see the duplicate route), so a worker
  // who already satisfies the need would otherwise show as an unfulfilled
  // gap forever after the day it was first dispatched.
  // A driver & vehicle requisition is fulfilled when the requesting group's
  // Driver & Vehicle is that exact one.
  const groups = await prisma.workDistributionGroup.findMany({
    where: { sourceEntryId: { in: rows.map((r) => r.sectionEntry.id) } },
    select: {
      sourceEntryId: true,
      driverVehicle: { select: { id: true, driverName: true, vehicle: true } },
      workers: { where: { onLeave: false }, select: { worker: { select: { designation: true } } } },
    },
  });
  const groupByEntryId = new Map(groups.map((g) => [g.sourceEntryId!, g]));

  const withComputed = rows.map((r) => {
    const group = groupByEntryId.get(r.sectionEntry.id);
    const designations = group?.workers.map((w) => w.worker.designation) || [];
    const fulfilledCount = r.driverVehicleId
      ? Number(group?.driverVehicle?.id === r.driverVehicleId)
      : designations.filter((d) => d.trim().toLowerCase() === r.manpowerLabel.trim().toLowerCase()).length;
    return {
      ...r,
      fulfilledCount,
      requestingGroupDriver: group?.driverVehicle ? driverVehicleLabel(group.driverVehicle) : null,
      sectionEntry: {
        ...r.sectionEntry,
        displayTopic: r.sectionEntry.linkedTopic?.name ?? r.sectionEntry.topic ?? '',
      },
    };
  });

  return NextResponse.json(withComputed);
}

/**
 * Create a requisition against one of the current user's own Agenda 2
 * (WORK_DISTRIBUTION) entries — same permission as editing that entry
 * (canUserFillNode on its orgNodeId, or Admin/Director).
 */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const { sectionEntryId, targetOrgNodeId, manpowerTypeId, driverVehicleId, quantity, purpose } = await req.json();

  if (!sectionEntryId || !targetOrgNodeId || !!manpowerTypeId === !!driverVehicleId) {
    return NextResponse.json(
      { error: 'sectionEntryId, targetOrgNodeId and exactly one of manpowerTypeId / driverVehicleId are required' },
      { status: 400 }
    );
  }
  const qty = driverVehicleId ? 1 : Number(quantity);
  if (!Number.isFinite(qty) || qty < 1) {
    return NextResponse.json({ error: 'quantity must be at least 1' }, { status: 400 });
  }
  const trimmedPurpose = (purpose ?? '').trim();
  if (!trimmedPurpose) {
    return NextResponse.json({ error: 'purpose is required — say what the manpower is needed for.' }, { status: 400 });
  }

  const entry = await prisma.sectionEntry.findUnique({
    where: { id: sectionEntryId },
    include: { workPlan: { select: { status: true } } },
  });
  if (!entry || entry.section !== 'WORK_DISTRIBUTION' || !entry.orgNodeId) {
    return NextResponse.json({ error: 'That is not a valid Agenda 2 entry to requisition from.' }, { status: 400 });
  }
  if (entry.workPlan?.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'This Work Plan is published and locked.' }, { status: 423 });
  }
  if (targetOrgNodeId === entry.orgNodeId) {
    return NextResponse.json({ error: 'Cannot requisition manpower from your own unit.' }, { status: 400 });
  }

  const isAllowed = await canUserFillNode({ id: userId, systemRole: role }, entry.orgNodeId);
  if (!isAllowed) {
    return NextResponse.json({ error: 'You are not the head responsible for this unit/section, and are not Admin/Director.' }, { status: 403 });
  }

  const targetNode = await prisma.orgNode.findUnique({ where: { id: targetOrgNodeId } });
  if (!targetNode) return NextResponse.json({ error: 'Target unit not found.' }, { status: 400 });

  let manpowerLabel: string;
  if (driverVehicleId) {
    const owner = await getDriverOwnerNode();
    if (!owner || owner.id !== targetOrgNodeId) {
      return NextResponse.json({ error: `Drivers & vehicles can only be requisitioned from ${DRIVER_OWNER_UNIT_NAME}.` }, { status: 400 });
    }
    const dv = await prisma.driverVehicle.findUnique({ where: { id: driverVehicleId } });
    if (!dv || !dv.active) return NextResponse.json({ error: 'That driver & vehicle is not available.' }, { status: 400 });
    const existing = await prisma.manpowerRequisition.findFirst({ where: { sectionEntryId, driverVehicleId: { not: null } } });
    if (existing) {
      return NextResponse.json(
        { error: `This entry already requisitions ${existing.manpowerLabel} — a Work Distribution group holds one Driver & Vehicle.` },
        { status: 409 }
      );
    }
    manpowerLabel = driverVehicleLabel(dv);
  } else {
    const manpowerType = await prisma.manpowerType.findUnique({ where: { id: manpowerTypeId } });
    if (!manpowerType || !manpowerType.active) {
      return NextResponse.json({ error: 'That manpower type is not available.' }, { status: 400 });
    }
    manpowerLabel = manpowerType.label;
  }

  const count = await prisma.manpowerRequisition.count({ where: { sectionEntryId } });
  const row = await prisma.manpowerRequisition.create({
    data: {
      sectionEntryId,
      targetOrgNodeId,
      manpowerTypeId: manpowerTypeId || null,
      driverVehicleId: driverVehicleId || null,
      manpowerLabel,
      quantity: Math.round(qty),
      purpose: trimmedPurpose,
      createdByUserId: userId,
      order: count,
    },
    include: {
      sectionEntry: { select: ENTRY_SELECT },
      targetOrgNode: { select: { id: true, name: true } },
      manpowerType: { select: { id: true, label: true, active: true } },
      createdBy: { select: { id: true, name: true, designation: true } },
      fulfillments: { include: { worker: true } },
    },
  });

  return NextResponse.json(row, { status: 201 });
}
