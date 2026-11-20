import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { myNodeIds, ownerNodesByDesignation } from '@/lib/workerOwnership';

/** The worker's own unit head answers a reservation request: { decision: 'accept' | 'reject' }. */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = (session.user as any).id;
  const role = (session.user as any).role;

  const r = await prisma.workerReservation.findUnique({ where: { id: params.id }, include: { worker: { select: { designation: true } } } });
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (r.status !== 'PENDING') return NextResponse.json({ error: 'This request has already been answered.' }, { status: 409 });

  const { decision } = await req.json();
  if (decision !== 'accept' && decision !== 'reject') return NextResponse.json({ error: 'decision must be accept or reject' }, { status: 400 });

  const ownerIds = (await ownerNodesByDesignation()).get(r.worker.designation) ?? [];
  const mine = await myNodeIds(userId, role);
  const allowed = role === 'ADMIN' || role === 'DIRECTOR' || ownerIds.some((id) => mine.has(id));
  if (!allowed) return NextResponse.json({ error: "Only the head of this worker's unit can answer this request." }, { status: 403 });

  if (decision === 'accept') {
    const clash = await prisma.workerReservation.findFirst({
      where: { workerId: r.workerId, date: r.date, status: 'ACCEPTED', id: { not: r.id } },
    });
    if (clash) return NextResponse.json({ error: 'This worker is already reserved by another unit that day.' }, { status: 409 });
  }

  const updated = await prisma.workerReservation.update({
    where: { id: r.id },
    data: { status: decision === 'accept' ? 'ACCEPTED' : 'REJECTED', decidedByName: (session.user as any).name ?? null },
  });
  return NextResponse.json(updated);
}

/** Cancel a reservation — the person who made it, a head of the unit it's for, or Admin/Director. */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = (session.user as any).id;
  const role = (session.user as any).role;

  const r = await prisma.workerReservation.findUnique({ where: { id: params.id } });
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const mine = await myNodeIds(userId, role);
  const allowed = role === 'ADMIN' || role === 'DIRECTOR' || r.requestedById === userId || mine.has(r.forOrgNodeId);
  if (!allowed) return NextResponse.json({ error: 'You cannot cancel this reservation.' }, { status: 403 });

  await prisma.workerReservation.delete({ where: { id: r.id } });
  return NextResponse.json({ ok: true });
}
