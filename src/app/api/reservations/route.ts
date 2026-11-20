import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { dayFromISO, myNodeIds, ownerNodesByDesignation, ownsWorker } from '@/lib/workerOwnership';

function todayUTC() {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

/**
 * Reservations from today on that concern this user: ones they asked for or
 * that are for their units, plus requests for their units' workers waiting on
 * their answer. Admin/Director see all.
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = (session.user as any).id;
  const role = (session.user as any).role;
  const isAdminOrDirector = role === 'ADMIN' || role === 'DIRECTOR';

  const { searchParams } = new URL(req.url);
  const from = dayFromISO(searchParams.get('from')) ?? todayUTC();

  const [rows, owners, mine] = await Promise.all([
    prisma.workerReservation.findMany({
      where: { date: { gte: from } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      include: {
        worker: { select: { id: true, name: true, designation: true } },
        forOrgNode: { select: { id: true, name: true } },
        requestedBy: { select: { id: true, name: true } },
      },
    }),
    ownerNodesByDesignation(),
    myNodeIds(userId, role),
  ]);
  const nodeNames = new Map((await prisma.orgNode.findMany({ select: { id: true, name: true } })).map((n) => [n.id, n.name]));

  const out = rows
    .map((r) => {
      const ownerIds = owners.get(r.worker.designation) ?? [];
      const canDecide = r.status === 'PENDING' && (isAdminOrDirector || ownerIds.some((id) => mine.has(id)));
      const mineAsRequester = r.requestedById === userId || mine.has(r.forOrgNodeId);
      return {
        ...r,
        ownerNames: ownerIds.map((id) => nodeNames.get(id) ?? '').filter(Boolean),
        canDecide,
        canCancel: isAdminOrDirector || mineAsRequester,
        visible: isAdminOrDirector || mineAsRequester || canDecide || ownerIds.some((id) => mine.has(id)),
      };
    })
    .filter((r) => r.visible);
  return NextResponse.json(out);
}

/**
 * Book one or more workers for one or more coming days, for one of my units.
 * Own-unit (or shared) workers are confirmed at once; other units' workers
 * wait for that unit's head.
 */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = (session.user as any).id;
  const role = (session.user as any).role;

  const body = await req.json();
  const workerIds: string[] = Array.isArray(body.workerIds) ? body.workerIds : [];
  const dates = (Array.isArray(body.dates) ? body.dates : []).map(dayFromISO).filter((d: Date | null): d is Date => !!d);
  const forOrgNodeId: string = body.forOrgNodeId;
  const note: string | null = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;
  if (workerIds.length === 0 || dates.length === 0 || !forOrgNodeId) {
    return NextResponse.json({ error: 'Pick at least one worker, one date and the unit you are reserving for.' }, { status: 400 });
  }
  if (dates.some((d: Date) => d < todayUTC())) {
    return NextResponse.json({ error: 'Reservations can only be made for today or later.' }, { status: 400 });
  }

  const mine = await myNodeIds(userId, role);
  if (!mine.has(forOrgNodeId)) {
    return NextResponse.json({ error: 'You can only reserve workers for a unit you are head of.' }, { status: 403 });
  }

  const [workers, owners, existing] = await Promise.all([
    prisma.worker.findMany({ where: { id: { in: workerIds } }, select: { id: true, name: true, designation: true } }),
    ownerNodesByDesignation(),
    prisma.workerReservation.findMany({
      where: { workerId: { in: workerIds }, date: { in: dates }, status: { in: ['PENDING', 'ACCEPTED'] } },
      include: { forOrgNode: { select: { name: true } }, worker: { select: { name: true } } },
    }),
  ]);
  if (existing.length > 0) {
    const e = existing[0];
    return NextResponse.json(
      { error: `${e.worker.name} is already reserved for ${e.forOrgNode.name} on ${e.date.toISOString().slice(0, 10)}.` },
      { status: 409 }
    );
  }

  let confirmed = 0;
  let pending = 0;
  const data = [];
  for (const w of workers) {
    const own = ownsWorker(owners.get(w.designation) ?? [], mine);
    for (const date of dates) {
      data.push({ workerId: w.id, date, forOrgNodeId, requestedById: userId, note, status: own ? 'ACCEPTED' : 'PENDING' });
      if (own) confirmed++;
      else pending++;
    }
  }
  await prisma.workerReservation.createMany({ data });
  return NextResponse.json({ confirmed, pending }, { status: 201 });
}
