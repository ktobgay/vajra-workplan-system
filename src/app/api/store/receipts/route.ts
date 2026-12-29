import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { monthRange, notStore, parseDay, storeSession } from '@/lib/storeAccess';
import { addReceivedToStock, parseLines } from '@/lib/storeReceipts';
import { startBatches, syncBatches } from '@/lib/fifoLedger';

/** Bills / items received — ?month=YYYY-MM. Store head (or Director). */
export async function GET(req: Request) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();
  const range = monthRange(new URL(req.url).searchParams.get('month'));
  if (!range) return NextResponse.json({ error: 'month (YYYY-MM) is required' }, { status: 400 });
  const rows = await prisma.storeReceipt.findMany({
    where: { receivedOn: { gte: range.from, lt: range.to } },
    orderBy: [{ receivedOn: 'asc' }, { createdAt: 'asc' }],
    include: { lines: { orderBy: { order: 'asc' }, include: { tool: { select: { code: true } } } }, createdBy: { select: { name: true } } },
  });
  return NextResponse.json(rows);
}

/**
 * Body: { receivedOn, supplier, invoiceNo, invoiceDate, amount?, projectSite,
 * remarks, orgNodeId (store for new items), lines: [{toolId?, itemName,
 * specification, quantity, unit, rate}], gstPct?, transportCharge?,
 * loadingCharge?, unloadingCharge? }. Lines add to stock (a batch each);
 * amount defaults to the lines' total with GST and charges.
 */
export async function POST(req: Request) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();

  const b = await req.json();
  const receivedOn = parseDay(b.receivedOn);
  const supplier = String(b.supplier ?? '').trim();
  if (!receivedOn) return NextResponse.json({ error: 'Received date is required.' }, { status: 400 });
  if (!supplier) return NextResponse.json({ error: 'Supplier name is required.' }, { status: 400 });
  const { lines, error } = parseLines(b.lines);
  if (error) return NextResponse.json({ error }, { status: 400 });
  const linesTotal = lines.reduce((sum, l) => sum + l.quantity * (l.rate ?? 0), 0);
  const extra = { gstPct: 0, transportCharge: 0, loadingCharge: 0, unloadingCharge: 0 };
  for (const k of Object.keys(extra) as (keyof typeof extra)[]) {
    extra[k] = Number(b[k] ?? 0);
    if (!Number.isFinite(extra[k]) || extra[k] < 0) return NextResponse.json({ error: 'GST and charges must be 0 or more.' }, { status: 400 });
  }
  const billTotal = Math.round((linesTotal * (1 + extra.gstPct / 100) + extra.transportCharge + extra.loadingCharge + extra.unloadingCharge) * 100) / 100;
  const amount = b.amount === '' || b.amount == null ? billTotal : Number(b.amount);
  if (!Number.isFinite(amount) || amount < 0) return NextResponse.json({ error: 'Amount must be 0 or more.' }, { status: 400 });
  if (lines.some((l) => !l.toolId) && !b.orgNodeId) {
    return NextResponse.json({ error: 'Pick the store that new items go into.' }, { status: 400 });
  }

  await startBatches(s.user.name);
  const toolIds = await addReceivedToStock(lines, b.orgNodeId || null);
  const row = await prisma.storeReceipt.create({
    data: {
      receivedOn,
      supplier,
      invoiceNo: String(b.invoiceNo ?? '').trim() || null,
      invoiceDate: parseDay(b.invoiceDate),
      amount,
      projectSite: String(b.projectSite ?? '').trim() || null,
      remarks: String(b.remarks ?? '').trim() || null,
      createdById: s.user.id,
      ...extra,
      lines: { create: lines.map((l, i) => ({ ...l, toolId: toolIds[i], order: i })) },
    },
  });
  await syncBatches(toolIds, s.user.name);
  return NextResponse.json(row, { status: 201 });
}
