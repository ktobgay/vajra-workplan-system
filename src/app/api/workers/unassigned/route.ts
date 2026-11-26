import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { unavailableForDate } from '@/lib/dailyAttendance';
import { dayFromISO, myNodeIds, ownerNodesByDesignation } from '@/lib/workerOwnership';
import { isOnLongLeave } from '@/lib/longLeave';

/**
 * GET ?date=YYYY-MM-DD — the workers under me (by their unit, from Master
 * Data) who are free that day but not placed in any Work Distribution group,
 * grouped by unit. Admin/Director see every unit, plus shared workers.
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = (session.user as any).id;
  const role = (session.user as any).role;
  const isAdminOrDirector = role === 'ADMIN' || role === 'DIRECTOR';

  const date = dayFromISO(new URL(req.url).searchParams.get('date'));
  if (!date) return NextResponse.json({ error: 'date (YYYY-MM-DD) is required' }, { status: 400 });

  const [workers, owners, mine, unavailable, assignedRows, reservations, nodes] = await Promise.all([
    prisma.worker.findMany({ where: { active: true }, orderBy: { order: 'asc' }, select: { id: true, name: true, designation: true, onLongLeave: true, longLeaveFrom: true, longLeaveTo: true } }),
    ownerNodesByDesignation(),
    myNodeIds(userId, role),
    unavailableForDate(date),
    prisma.workDistributionWorker.findMany({
      where: { share: { gt: 0 }, workDistribution: { distributionDate: date } },
      select: { workerId: true, onLeave: true },
    }),
    prisma.workerReservation.findMany({
      where: { date, status: 'ACCEPTED' },
      include: { forOrgNode: { select: { name: true } } },
    }),
    prisma.orgNode.findMany({ select: { id: true, name: true, order: true } }),
  ]);
  const nodeName = new Map(nodes.map((n) => [n.id, n.name]));
  const assigned = new Set(assignedRows.map((r) => r.workerId));
  const onLeaveToday = new Set(assignedRows.filter((r) => r.onLeave).map((r) => r.workerId));
  const reservedFor = new Map(reservations.map((r) => [r.workerId, r.forOrgNode.name]));

  const groups = new Map<string, { nodeId: string; nodeName: string; total: number; workers: any[] }>();
  let total = 0;
  let placed = 0;
  let away = 0;
  for (const w of workers) {
    const ownerIds = owners.get(w.designation) ?? [];
    const myOwners = isAdminOrDirector ? ownerIds : ownerIds.filter((id) => mine.has(id));
    let key: string | null = null;
    if (myOwners.length > 0) key = myOwners[0];
    else if (isAdminOrDirector && ownerIds.length === 0) key = 'shared';
    if (!key) continue;

    total++;
    const g =
      groups.get(key) ??
      { nodeId: key, nodeName: key === 'shared' ? 'Shared (company-wide)' : nodeName.get(key) ?? 'Unit', total: 0, workers: [] };
    g.total++;
    groups.set(key, g);

    if (isOnLongLeave(w, date) || unavailable.workerIds.has(w.id) || onLeaveToday.has(w.id)) {
      away++;
      continue;
    }
    if (assigned.has(w.id)) {
      placed++;
      continue;
    }
    g.workers.push({ id: w.id, name: w.name, designation: w.designation, reservedFor: reservedFor.get(w.id) ?? null });
  }

  const list = Array.from(groups.values()).sort((a, b) => b.workers.length - a.workers.length || a.nodeName.localeCompare(b.nodeName));
  return NextResponse.json({
    total,
    assigned: placed,
    away,
    unassigned: list.reduce((n, g) => n + g.workers.length, 0),
    groups: list,
  });
}
