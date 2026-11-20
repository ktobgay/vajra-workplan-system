import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import fs from 'fs';
import path from 'path';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { siteLogoTone } from '@/lib/sites';
import { getOrgTree } from '@/lib/org';
import { buildOrgColorMap } from '@/lib/orgColors';
import { buildWorkPlanHtml } from '@/lib/pdf-template';
import { launchPdfBrowser } from '@/lib/pdfBrowser';
import { getWorkPlanForPdf } from '@/lib/workPlanPdfData';

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const plan = await getWorkPlanForPdf(params.id);
  if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const brand =
    (await prisma.brandSettings.findUnique({ where: { id: 1 } })) ||
    (await prisma.brandSettings.create({ data: {} }));

  // Inline the logo as a data URI so Chromium doesn't need a network hop.
  let logoDataUri: string | null = null;
  try {
    const logoPath = path.join(process.cwd(), 'public', 'branding', `logo-${siteLogoTone(currentSite())}.png`);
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
        'Content-Disposition': `${new URL(req.url).searchParams.get('inline') ? 'inline' : 'attachment'}; filename="Work-Plan-${params.id}.pdf"`,
      },
    });
  } finally {
    await browser.close();
  }
}
