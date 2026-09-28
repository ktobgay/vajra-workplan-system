import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import fs from 'fs';
import path from 'path';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getOrgTree } from '@/lib/org';
import { buildOrgColorMap } from '@/lib/orgColors';
import { buildWorkPlanHtml } from '@/lib/pdf-template';
import { launchPdfBrowser } from '@/lib/pdfBrowser';

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const plan = await prisma.workPlan.findUnique({
    where: { id: params.id },
    include: {
      sods: { include: { user: true } },
      attendees: { orderBy: { order: 'asc' }, include: { user: { select: { name: true, designation: true } } } },
      entries: {
        orderBy: { order: 'asc' },
        include: {
          orgNode: true,
          linkedTopic: true,
          manpowerRequisitions: { orderBy: { order: 'asc' }, include: { targetOrgNode: { select: { name: true } } } },
          items: { orderBy: { order: 'asc' }, select: { text: true, manpowerLines: true } },
        },
      },
    },
  });
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Same live-derive as the on-screen view — a linked attendee always shows
  // their current name/designation, not a stale snapshot from when they were added.
  plan.attendees = plan.attendees.map((a) => ({
    ...a,
    name: a.user?.name ?? a.name,
    designation: a.user?.designation ?? a.designation,
  })) as any;

  // Same for Agenda 2's topic — always the linked Topic's current name.
  plan.entries = plan.entries.map((e) => ({
    ...e,
    topic: e.linkedTopic?.name ?? e.topic,
  })) as any;

  const brand =
    (await prisma.brandSettings.findUnique({ where: { id: 1 } })) ||
    (await prisma.brandSettings.create({ data: {} }));

  // Inline the logo as a data URI so Chromium doesn't need a network hop.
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

  const colorMap = buildOrgColorMap(await getOrgTree());

  const html = buildWorkPlanHtml(plan as any, brand, logoDataUri, colorMap);

  const browser = await launchPdfBrowser();
  try {
    const page = await browser.newPage();
    // The HTML has no real network dependency — the logo is already inlined
    // as a base64 data URI — so 'domcontentloaded' is both correct and
    // faster. 'networkidle0' waits for Chromium's *own* background network
    // chatter (safe-browsing/telemetry checks) to go quiet too, which can
    // hang for the full 30s timeout on a restricted-network host like
    // Render even though the page itself never needed the network.
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    const pdfBuffer = await page.pdf({ format: 'A4', printBackground: true });

    return new NextResponse(pdfBuffer as any, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="Work-Plan-${params.id}.pdf"`,
      },
    });
  } finally {
    await browser.close();
  }
}
