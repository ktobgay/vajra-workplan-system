import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

/**
 * One-off repair for rosters duplicated before the duplicate route carried
 * Manpower Requisitions over: a worker who was dispatched on a requisition in
 * the source roster (default: the previous day's) but sits untagged in this
 * one gets a copy of that requisition on their group's agenda entry and is
 * tagged to it again — so their own dispatching unit's head, not the site's
 * head, controls their hours/OT. Admin/Director only. Safe to run twice.
 * Body (optional): { fromDistributionId }. Pass { dryRun: true } to preview.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const role = (session.user as any).role;
  if (role !== 'ADMIN' && role !== 'DIRECTOR') return NextResponse.json({ error: 'Admin or Director only.' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const target = await prisma.workDistribution.findUnique({
    where: { id: params.id },
    include: { groups: { include: { workers: true } } },
  });
  if (!target) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const source = body.fromDistributionId
    ? await prisma.workDistribution.findUnique({ where: { id: body.fromDistributionId }, include: { groups: { include: { workers: { include: { requisition: true } } } } } })
    : await prisma.workDistribution.findFirst({
        where: { distributionDate: { lt: target.distributionDate } },
        orderBy: { distributionDate: 'desc' },
        include: { groups: { include: { workers: { include: { requisition: true } } } } },
      });
  if (!source) return NextResponse.json({ error: 'No source roster found.' }, { status: 404 });

  const sourceTag = new Map<string, NonNullable<(typeof source.groups)[number]['workers'][number]['requisition']>>();
  for (const g of source.groups) for (const w of g.workers) if (w.requisition) sourceTag.set(w.workerId, w.requisition);

  // Copies made for this repair, keyed by original requisition + new entry, so
  // workers who shared a requisition share its copy too.
  const copies = new Map<string, string>();
  const existing = await prisma.manpowerRequisition.findMany({
    where: { sectionEntry: { workPlanId: target.workPlanId ?? undefined } },
  });
  const relinked: string[] = [];
  const skipped: string[] = [];

  for (const g of target.groups) {
    for (const w of g.workers) {
      if (w.requisitionId) continue;
      const r = sourceTag.get(w.workerId);
      if (!r) continue;
      if (!g.sourceEntryId) {
        skipped.push(w.id);
        continue;
      }
      const key = `${r.id}|${g.sourceEntryId}`;
      let copyId = copies.get(key);
      if (!copyId) {
        // A copy from an earlier run of this repair (same entry, unit, type, purpose)?
        const prior = existing.find(
          (x) =>
            x.sectionEntryId === g.sourceEntryId &&
            x.targetOrgNodeId === r.targetOrgNodeId &&
            x.manpowerTypeId === r.manpowerTypeId &&
            !x.driverVehicleId &&
            x.purpose === r.purpose &&
            x.createdAt.getTime() === r.createdAt.getTime()
        );
        if (prior) copyId = prior.id;
        else if (!body.dryRun) {
          const c = await prisma.manpowerRequisition.create({
            data: {
              sectionEntryId: g.sourceEntryId,
              targetOrgNodeId: r.targetOrgNodeId,
              manpowerTypeId: r.manpowerTypeId,
              manpowerLabel: r.manpowerLabel,
              quantity: r.quantity,
              order: r.order,
              purpose: r.purpose,
              createdByUserId: r.createdByUserId,
              createdAt: r.createdAt,
            },
          });
          copyId = c.id;
        } else copyId = 'dry-run';
        copies.set(key, copyId);
      }
      if (!body.dryRun) await prisma.workDistributionWorker.update({ where: { id: w.id }, data: { requisitionId: copyId } });
      relinked.push(w.id);
    }
  }

  // A copy holds as many as were actually carried over to that entry.
  if (!body.dryRun) {
    for (const id of new Set(copies.values())) {
      const n = await prisma.workDistributionWorker.count({ where: { requisitionId: id, workDistributionId: target.id } });
      await prisma.manpowerRequisition.update({ where: { id }, data: { quantity: Math.max(1, n) } });
    }
  }

  return NextResponse.json({ source: source.distributionDate, relinked: relinked.length, requisitionsCreated: copies.size, skippedNoEntry: skipped.length, dryRun: !!body.dryRun });
}
