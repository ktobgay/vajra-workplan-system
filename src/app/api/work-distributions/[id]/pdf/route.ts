import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import fs from 'fs';
import path from 'path';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { buildWorkDistributionHtml } from '@/lib/pdf-template-distribution';
import { STANDING_ASSIGNMENT_GROUPS } from '@/lib/standingWorkAssignments';
import { launchPdfBrowser } from '@/lib/pdfBrowser';

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dist = await prisma.workDistribution.findUnique({
    where: { id: params.id },
    include: {
      compiledBy: true,
      groups: {
        orderBy: { order: 'asc' },
        include: {
          orgNode: { select: { name: true } },
          driverVehicle: true,
          workers: { orderBy: { order: 'asc' }, include: { worker: true } },
          tools: { orderBy: { order: 'asc' }, include: { tool: true } },
          sourceEntry: {
            select: {
              topic: true,
              topicId: true,
              linkedTopic: { select: { name: true } },
              discussionPoints: true,
              orgNode: { select: { name: true } },
            },
          },
        },
      },
    },
  });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Site location, remarks & unit/section always reflect the current Agenda 2 entry.
  dist.groups = dist.groups.map((g) => {
    const orgNode = g.sourceEntry?.orgNode || g.orgNode;
    const liveTopic = g.sourceEntry ? g.sourceEntry.linkedTopic?.name ?? g.sourceEntry.topic ?? '' : null;
    return {
      ...g,
      orgNode,
      siteLocation: g.sourceEntry ? liveTopic || '' : g.siteLocation,
      remarks: g.sourceEntry ? g.sourceEntry.discussionPoints : g.remarks,
      topicId: g.sourceEntry?.topicId ?? null,
    };
  }) as any;

  // Every worker in Master Data should show up on the roster even if they
  // weren't dispatched to a group today — trailing "Not yet assigned" rows.
  const assignedWorkerIds = new Set(dist.groups.flatMap((g) => g.workers.map((w) => w.workerId)));
  const allWorkers = await prisma.worker.findMany({ where: { active: true }, orderBy: [{ orgNodeId: 'asc' }, { order: 'asc' }] });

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

  // Every unassigned worker, split into three trailing blocks in this exact
  // order: regular workers, driver/operator workers (Worker.isDriver — the
  // Master Data flag, not the separate Drivers & Vehicles list), then
  // everyone on long-term leave (driver or not) always last.
  const baseUnassigned = allWorkers.filter((w) => !assignedWorkerIds.has(w.id) && !standingWorkerIds.has(w.id));
  const unassignedWorkers = baseUnassigned.filter((w) => !w.isDriver && !w.onLongLeave);
  const unassignedDriverWorkers = baseUnassigned.filter((w) => w.isDriver && !w.onLongLeave);
  const unassignedLongLeaveWorkers = baseUnassigned.filter((w) => w.onLongLeave);

  const brand =
    (await prisma.brandSettings.findUnique({ where: { id: 1 } })) ||
    (await prisma.brandSettings.create({ data: {} }));

  let logoDataUri: string | null = null;
  try {
    const logoPath = path.join(process.cwd(), 'public', 'branding', 'logo.png');
    if (fs.existsSync(logoPath)) {
      const buf = fs.readFileSync(logoPath);
      logoDataUri = `data:image/png;base64,${buf.toString('base64')}`;
    }
  } catch {
    // No logo uploaded yet — PDF renders without one.
  }

  const html = buildWorkDistributionHtml(
    { ...dist, unassignedWorkers, unassignedDriverWorkers, unassignedLongLeaveWorkers, standingAssignments } as any,
    brand,
    logoDataUri
  );

  const browser = await launchPdfBrowser();
  try {
    const page = await browser.newPage();
    // See work-plans/[id]/pdf/route.ts for why domcontentloaded, not
    // networkidle0 — this page has no real network dependency either.
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    const pdfBuffer = await page.pdf({ format: 'A4', landscape: true, printBackground: true });

    return new NextResponse(pdfBuffer as any, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="Work-Distribution-${params.id}.pdf"`,
      },
    });
  } finally {
    await browser.close();
  }
}
