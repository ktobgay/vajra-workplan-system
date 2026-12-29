import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { notStore, parseDay, storeSession } from '@/lib/storeAccess';
import { removeReceivedFromStock } from '@/lib/storeReceipts';
import { startBatches, syncBatches } from '@/lib/fifoLedger';

/** Edit a bill's details (not its item lines — delete and add again for those). */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();
  const b = await req.json();
  const data: Record<string, any> = {};
  if (b.supplier !== undefined) {
    const v = String(b.supplier).trim();
    if (!v) return NextResponse.json({ error: 'Supplier name is required.' }, { status: 400 });
    data.supplier = v;
  }
  for (const k of ['invoiceNo', 'projectSite', 'remarks'] as const) if (b[k] !== undefined) data[k] = String(b[k] ?? '').trim() || null;
  if (b.invoiceDate !== undefined) data.invoiceDate = parseDay(b.invoiceDate);
  if (b.receivedOn !== undefined) {
    const d = parseDay(b.receivedOn);
    if (!d) return NextResponse.json({ error: 'Received date is required.' }, { status: 400 });
    data.receivedOn = d;
  }
  if (b.amount !== undefined) {
    const n = Number(b.amount);
    if (!Number.isFinite(n) || n < 0) return NextResponse.json({ error: 'Amount must be 0 or more.' }, { status: 400 });
    data.amount = n;
  }
  const row = await prisma.storeReceipt.update({ where: { id: params.id }, data });
  return NextResponse.json(row);
}

/** Deleting a bill takes its item quantities back out of stock. */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();
  const row = await prisma.storeReceipt.findUnique({ where: { id: params.id }, include: { lines: true } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  await startBatches(s.user.name);
  await removeReceivedFromStock(row.lines);
  await prisma.storeReceipt.delete({ where: { id: params.id } });
  await syncBatches(row.lines.map((l) => l.toolId), s.user.name);
  return NextResponse.json({ ok: true });
}
