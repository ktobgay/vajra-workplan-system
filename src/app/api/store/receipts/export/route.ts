import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { monthRange, notStore, storeSession } from '@/lib/storeAccess';
import { companyName, receiptsWorkbook, xlsxResponseHeaders } from '@/lib/storeRegisters';

const MONTHS = ['Jan', 'Feb', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Bills register as Excel: ?month=YYYY-MM (one sheet) or ?year=YYYY (a sheet per month, like the store's own file). */
export async function GET(req: Request) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();

  const sp = new URL(req.url).searchParams;
  const month = monthRange(sp.get('month'));
  const year = Number(sp.get('year'));
  let from: Date;
  let to: Date;
  let label: string;
  if (month) {
    ({ from, to } = month);
    label = `${MONTHS[month.mo]} ${month.y}`;
  } else if (year > 2000) {
    from = new Date(Date.UTC(year, 0, 1));
    to = new Date(Date.UTC(year + 1, 0, 1));
    label = String(year);
  } else {
    return NextResponse.json({ error: 'month (YYYY-MM) or year (YYYY) is required' }, { status: 400 });
  }

  const rows = await prisma.storeReceipt.findMany({
    where: { receivedOn: { gte: from, lt: to } },
    orderBy: [{ receivedOn: 'asc' }, { createdAt: 'asc' }],
    include: { lines: { orderBy: { order: 'asc' } } },
  });
  const months = month
    ? [{ label: MONTHS[month.mo], rows }]
    : MONTHS.map((m, i) => ({ label: m, rows: rows.filter((r) => r.receivedOn.getUTCMonth() === i) }));

  const buf = await receiptsWorkbook(months, await companyName(), s.user.name);
  return new NextResponse(buf as ArrayBuffer, { headers: xlsxResponseHeaders(`Bills-submitted-${label.replace(' ', '-')}.xlsx`) });
}
