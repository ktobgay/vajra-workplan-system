import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import fs from 'fs';
import path from 'path';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { siteLogoTone } from '@/lib/sites';
import { launchPdfBrowser } from '@/lib/pdfBrowser';
import { parseAttendanceDate } from '@/lib/dailyAttendance';
import { attendanceHtml, attendanceXlsx, buildAttendanceExport } from '@/lib/dailyAttendanceExport';

/**
 * Daily Attendance export — any signed-in user.
 *   ?type=daily&date=YYYY-MM-DD   or   ?type=monthly&month=YYYY-MM
 *   &format=xlsx|pdf
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const sp = new URL(req.url).searchParams;
  const type = sp.get('type') === 'monthly' ? 'monthly' : 'daily';
  const format = sp.get('format') === 'pdf' ? 'pdf' : 'xlsx';
  const start = type === 'daily' ? parseAttendanceDate(sp.get('date')) : parseAttendanceDate(`${sp.get('month') ?? ''}-01`);
  if (!start) {
    return NextResponse.json({ error: type === 'daily' ? 'date (YYYY-MM-DD) is required' : 'month (YYYY-MM) is required' }, { status: 400 });
  }

  const [data, brand] = await Promise.all([buildAttendanceExport(type, start), prisma.brandSettings.findUnique({ where: { id: 1 } })]);
  const companyName = brand?.companyName || 'Vajra Builders Pvt. Ltd.';
  const fileBase = `Attendance-${type === 'daily' ? 'Daily' : 'Monthly'}-${data.fileLabel}`;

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
      landscape: type === 'monthly',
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
