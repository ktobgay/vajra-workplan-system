import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import ExcelJS from 'exceljs';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isMechanicalHeadStrict } from '@/lib/org';

/**
 * Vehicle Engagement records as an .xlsx — `?month=YYYY-MM`, optionally
 * `&site=<name>` to export just that site. Same access as the page itself
 * (Director or the Mechanical unit head, not Admin).
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const allowed = await isMechanicalHeadStrict({ id: (session.user as any).id, systemRole: (session.user as any).role });
  if (!allowed) return NextResponse.json({ error: 'Only Director or the Mechanical unit head can export this — not Admin.' }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const match = /^(\d{4})-(\d{2})$/.exec(searchParams.get('month') ?? '');
  if (!match) return NextResponse.json({ error: 'month is required, as YYYY-MM' }, { status: 400 });
  const year = Number(match[1]);
  const month = Number(match[2]);
  const site = searchParams.get('site')?.trim() || '';

  // Dates are stored as UTC-midnight timestamps.
  const rows = await prisma.vehicleEngagementRecord.findMany({
    where: {
      date: { gte: new Date(Date.UTC(year, month - 1, 1)), lt: new Date(Date.UTC(year, month, 1)) },
      ...(site ? { site } : {}),
    },
    orderBy: [{ date: 'asc' }, { order: 'asc' }],
    include: { driverVehicle: { select: { driverName: true, vehicle: true, vehicleNumberPlate: true } } },
  });

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Vehicle Engagement');
  ws.columns = [
    { header: 'Date', key: 'date', width: 13 },
    { header: 'Driver / Operator', key: 'driver', width: 24 },
    { header: 'Vehicle', key: 'vehicle', width: 24 },
    { header: 'Plate No.', key: 'plate', width: 14 },
    { header: 'Site', key: 'site', width: 22 },
    { header: 'Km/Hr', key: 'kmHr', width: 10 },
    { header: 'Rate', key: 'rate', width: 10 },
    { header: 'Amount', key: 'amount', width: 14 },
    { header: 'Work Executed', key: 'work', width: 36 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9CBBE' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  let total = 0;
  for (const r of rows) {
    const amount = r.kmHr != null && r.rate != null ? r.kmHr * r.rate : null;
    total += amount ?? 0;
    ws.addRow({
      date: r.date,
      driver: r.driverVehicle.driverName,
      vehicle: r.driverVehicle.vehicle ?? '',
      plate: r.driverVehicle.vehicleNumberPlate ?? '',
      site: r.site,
      kmHr: r.kmHr,
      rate: r.rate,
      amount,
      work: r.workExecuted ?? '',
    });
  }
  ws.getColumn('date').numFmt = 'dd/mm/yyyy';
  ws.getColumn('amount').numFmt = '#,##0.00';
  const totalRow = ws.addRow({ date: 'Total', amount: total });
  totalRow.font = { bold: true };

  const buf = await wb.xlsx.writeBuffer();
  const label = `${year}-${String(month).padStart(2, '0')}${site ? `-${site.replace(/[^\w-]+/g, '_')}` : ''}`;
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="vehicle-engagement-${label}.xlsx"`,
    },
  });
}
