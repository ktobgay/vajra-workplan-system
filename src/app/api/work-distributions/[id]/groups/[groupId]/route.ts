import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { hasWorkDone } from '@/lib/workDone';
import { canUserFillNode, getGroupOrgNodeId } from '@/lib/org';
import { addGroupDriver, removeGroupDriver } from '@/lib/groupDriver';

export async function PATCH(req: Request, { params }: { params: { id: string; groupId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (dist.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Roster is published and locked. Ask Admin/Director to reopen it.' }, { status: 423 });
  }

  const groupOrgNodeId = await getGroupOrgNodeId(params.groupId);
  if (!groupOrgNodeId) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const isAllowed = await canUserFillNode({ id: userId, systemRole: role }, groupOrgNodeId);
  if (!isAllowed) {
    return NextResponse.json({ error: 'You are not the head responsible for this unit/section.' }, { status: 403 });
  }

  const body = await req.json();
  const data: Record<string, any> = {};

  if (body.outOfArea !== undefined) data.outOfArea = !!body.outOfArea;
  // { driverRemark: { driverVehicleId, remarks } } — one note per Driver & Vehicle.
  if (body.driverRemark && typeof body.driverRemark.driverVehicleId === 'string') {
    const text = typeof body.driverRemark.remarks === 'string' ? body.driverRemark.remarks.trim().slice(0, 300) : '';
    await prisma.workDistributionGroupDriver.updateMany({
      where: { groupId: params.groupId, driverVehicleId: body.driverRemark.driverVehicleId },
      data: { remarks: text || null },
    });
  }

  if (body.addDriverVehicleId) {
    const inWorkshop = await prisma.workDistributionVehicleStatus.findUnique({
      where: { workDistributionId_driverVehicleId: { workDistributionId: params.id, driverVehicleId: body.addDriverVehicleId } },
    });
    if (inWorkshop) return NextResponse.json({ error: 'That vehicle is under maintenance today.' }, { status: 409 });
  }

  if (body.addDriverVehicleId || body.removeDriverVehicleId) {
    const group = (await prisma.workDistributionGroup.findUnique({
      where: { id: params.groupId },
      select: { id: true, sourceEntryId: true, siteLocation: true, sourceEntry: { select: { topic: true, linkedTopic: { select: { name: true } } } } },
    }))!;
    const forDriver = {
      id: group.id,
      orgNodeId: groupOrgNodeId,
      sourceEntryId: group.sourceEntryId,
      siteLocation: group.sourceEntry ? group.sourceEntry.linkedTopic?.name ?? group.sourceEntry.topic ?? '' : group.siteLocation,
    };
    const failed = body.addDriverVehicleId
      ? await addGroupDriver(forDriver, body.addDriverVehicleId, userId)
      : await removeGroupDriver(forDriver, body.removeDriverVehicleId);
    if (failed) return NextResponse.json({ error: failed.error }, { status: failed.status });
  }

  const updated = await prisma.workDistributionGroup.update({
    where: { id: params.groupId },
    data,
    include: {
      orgNode: true,
      drivers: { orderBy: { order: 'asc' }, include: { driverVehicle: true } },
      createdBy: { select: { id: true, name: true, designation: true } },
      workers: { include: { worker: true } },
      tools: { include: { tool: true } },
      sourceEntry: { select: { id: true, manpowerLines: true } },
    },
  });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string; groupId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dist = await prisma.workDistribution.findUnique({ where: { id: params.id } });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (dist.status === 'PUBLISHED') {
    return NextResponse.json({ error: 'Roster is published and locked.' }, { status: 423 });
  }

  const groupOrgNodeId = await getGroupOrgNodeId(params.groupId);
  if (!groupOrgNodeId) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const isAllowed = await canUserFillNode({ id: userId, systemRole: role }, groupOrgNodeId);
  if (!isAllowed) {
    return NextResponse.json({ error: 'You are not the head responsible for this unit/section.' }, { status: 403 });
  }

  if (await hasWorkDone({ groupId: params.groupId })) {
    return NextResponse.json({ error: 'Work done is measured here. Delete those measurements first.' }, { status: 409 });
  }
  await prisma.workDistributionGroup.delete({ where: { id: params.groupId } });
  return NextResponse.json({ ok: true });
}
