import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import fs from 'fs';
import path from 'path';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { siteLogoTone } from '@/lib/sites';
import { buildWorkDistributionHtml } from '@/lib/pdf-template-distribution';
import { launchPdfBrowser } from '@/lib/pdfBrowser';
import { getWorkDistributionForPdf } from '@/lib/workDistributionPdfData';

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const data = await getWorkDistributionForPdf(params.id);
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const brand =
    (await prisma.brandSettings.findUnique({ where: { id: 1 } })) ||
    (await prisma.brandSettings.create({ data: {} }));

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

  const html = buildWorkDistributionHtml(data as any, brand, logoDataUri);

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
        'Content-Disposition': `${new URL(req.url).searchParams.get('inline') ? 'inline' : 'attachment'}; filename="Work-Distribution-${params.id}.pdf"`,
      },
    });
  } finally {
    await browser.close();
  }
}
