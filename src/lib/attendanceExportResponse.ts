import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { currentSite, prisma } from '@/lib/prisma';
import { siteLogoTone } from '@/lib/sites';
import { launchPdfBrowser } from '@/lib/pdfBrowser';
import { attendanceHtml, attendanceXlsx, type AttendanceExport } from '@/lib/dailyAttendanceExport';

/** Renders an attendance export as a styled .xlsx or .pdf download. */
export async function attendanceExportResponse(data: AttendanceExport, format: 'xlsx' | 'pdf', fileBase: string) {
  const brand = await prisma.brandSettings.findUnique({ where: { id: 1 } });
  const companyName = brand?.companyName || 'Vajra Builders Pvt. Ltd.';

  if (format === 'xlsx') {
    const buf = await attendanceXlsx(data, companyName);
    return new NextResponse(buf, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${fileBase}.xlsx"`,
      },
    });
  }

  let logoDataUri: string | null = null;
  try {
    const logoPath = path.join(process.cwd(), 'public', 'branding', `logo-${siteLogoTone(currentSite())}.png`);
    if (fs.existsSync(logoPath)) logoDataUri = `data:image/png;base64,${fs.readFileSync(logoPath).toString('base64')}`;
  } catch {
    // no logo — render without
  }

  const browser = await launchPdfBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(attendanceHtml(data, companyName, logoDataUri), { waitUntil: 'domcontentloaded' });
    const pdf = await page.pdf({
      format: 'A4',
      landscape: data.type === 'monthly',
      printBackground: true,
      margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' },
    });
    return new NextResponse(pdf as any, {
      headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${fileBase}.pdf"` },
    });
  } finally {
    await browser.close();
  }
}
