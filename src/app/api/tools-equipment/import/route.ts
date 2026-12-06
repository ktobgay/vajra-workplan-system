import { NextResponse } from 'next/server';
import { generateItemCode } from '@/lib/itemCode';
import { getServerSession } from 'next-auth';
import ExcelJS from 'exceljs';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canManageStoreProcurementMasterData } from '@/lib/org';

export const runtime = 'nodejs';

const COLUMNS = ['Item Name', 'Specification', 'Quantity', 'Unit', 'Rate', 'Amount', 'Remark'] as const;

/** Which column a header cell is, by its text — loose so a sheet the store
 * already keeps ("Material Description", "Qty", "Remarks"…) imports as is. */
function headerKey(text: string): 'name' | 'specification' | 'quantity' | 'unit' | 'rate' | 'amount' | 'remark' | 'sl' | null {
  const t = text.toLowerCase().replace(/[^a-z]/g, '');
  if (!t) return null;
  if (['slno', 'sl', 'sno', 'serialno', 'no'].includes(t)) return 'sl';
  if (t.startsWith('spec')) return 'specification';
  if (t.startsWith('item') || t === 'name' || t.startsWith('material') || t === 'description' || t.startsWith('particular')) return 'name';
  if (t.startsWith('qty') || t.startsWith('quantity')) return 'quantity';
  if (t === 'unit' || t === 'uom' || t === 'units') return 'unit';
  if (t.startsWith('rate') || t === 'unitprice' || t === 'price') return 'rate';
  if (t.startsWith('amount') || t === 'total') return 'amount';
  if (t.startsWith('remark') || t === 'note' || t === 'notes') return 'remark';
  return null;
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as any;
    if ('result' in o) return cellText(o.result);
    if ('richText' in o) return o.richText.map((r: any) => r.text).join('').trim();
    if ('text' in o) return String(o.text).trim();
  }
  return String(v).trim();
}

function cellNumber(v: ExcelJS.CellValue): number | null {
  const s = cellText(v).replace(/,/g, '').replace(/^(nu\.?|rs\.?|₹)\s*/i, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** GET — a blank Excel template with the expected columns. */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Items');
  ws.columns = [
    { header: 'Item Name', width: 30 },
    { header: 'Specification', width: 30 },
    { header: 'Quantity', width: 12 },
    { header: 'Unit', width: 10 },
    { header: 'Rate', width: 12 },
    { header: 'Amount', width: 14 },
    { header: 'Remark', width: 30 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.addRow(['Welding Machine', '400A, 3-phase', 2, 'nos', 45000, { formula: 'C2*E2' }, 'Example row — delete before importing']);
  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(Buffer.from(buf), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="store-items-template.xlsx"',
    },
  });
}

/**
 * POST (multipart: file, orgNodeId) — bulk-import a store's items from an
 * .xlsx sheet. The header row is found in the first 10 rows. An item already
 * in that store with the same Item Name + Specification gets the sheet's
 * quantity added to its stock (rate / unit / remark updated when given);
 * anything else is added as a new item with its own item code. Amount is
 * always Quantity × Rate, so the sheet's own Amount column is ignored.
 */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const allowed = await canManageStoreProcurementMasterData({ id: (session.user as any).id });
  if (!allowed) {
    return NextResponse.json({ error: 'Only the Store & Procurement Section head can manage this — not even Admin or Director.' }, { status: 403 });
  }

  const form = await req.formData();
  const file = form.get('file');
  const orgNodeId = String(form.get('orgNodeId') || '');
  if (!orgNodeId) return NextResponse.json({ error: 'Pick the store first.' }, { status: 400 });
  if (!(file instanceof Blob) || file.size === 0) return NextResponse.json({ error: 'Choose an Excel (.xlsx) file.' }, { status: 400 });
  if (file.size > 5 * 1024 * 1024) return NextResponse.json({ error: 'File is too large (max 5 MB).' }, { status: 400 });
  const node = await prisma.orgNode.findUnique({ where: { id: orgNodeId }, select: { id: true } });
  if (!node) return NextResponse.json({ error: 'That store was not found.' }, { status: 400 });

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(await file.arrayBuffer()) as any);
  } catch {
    return NextResponse.json({ error: 'Could not read that file. Save it as an Excel Workbook (.xlsx) and try again.' }, { status: 400 });
  }
  const ws = wb.worksheets[0];
  if (!ws) return NextResponse.json({ error: 'The file has no sheets.' }, { status: 400 });

  // Find the header row.
  let headerRow = 0;
  let colOf: Partial<Record<string, number>> = {};
  for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
    const map: Partial<Record<string, number>> = {};
    ws.getRow(r).eachCell((cell, col) => {
      const k = headerKey(cellText(cell.value));
      if (k && map[k] === undefined) map[k] = col;
    });
    if (map.name !== undefined) {
      headerRow = r;
      colOf = map;
      break;
    }
  }
  if (!headerRow) {
    return NextResponse.json({ error: `No header row found. The first row should have the columns: ${COLUMNS.join(', ')}.` }, { status: 400 });
  }

  const get = (row: ExcelJS.Row, k: string) => (colOf[k] !== undefined ? row.getCell(colOf[k]!).value : null);

  type Parsed = { name: string; specification: string | null; quantity: number | null; unit: string | null; rate: number | null; remark: string | null };
  const items: Parsed[] = [];
  const problems: string[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const name = cellText(get(row, 'name'));
    if (!name) continue; // blank / total rows
    if (/^(grand\s*)?total$/i.test(name)) continue;
    const qtyRaw = cellText(get(row, 'quantity'));
    const rateRaw = cellText(get(row, 'rate'));
    const quantity = cellNumber(get(row, 'quantity'));
    const rate = cellNumber(get(row, 'rate'));
    if (qtyRaw && quantity === null) problems.push(`Row ${r}: Quantity "${qtyRaw}" is not a number — left blank.`);
    if (rateRaw && rate === null) problems.push(`Row ${r}: Rate "${rateRaw}" is not a number — left blank.`);
    items.push({
      name,
      specification: cellText(get(row, 'specification')) || null,
      quantity,
      unit: cellText(get(row, 'unit')) || null,
      rate,
      remark: cellText(get(row, 'remark')) || null,
    });
  }
  if (items.length === 0) return NextResponse.json({ error: 'No items found under the header row.' }, { status: 400 });
  if (items.length > 2000) return NextResponse.json({ error: 'Too many rows (max 2000 per import).' }, { status: 400 });

  const existing = await prisma.toolEquipment.findMany({ where: { orgNodeId }, select: { id: true, name: true, specification: true } });
  const keyOf = (name: string, spec: string | null) => `${name.trim().toLowerCase()}|${(spec ?? '').trim().toLowerCase()}`;
  const byKey = new Map(existing.map((e) => [keyOf(e.name, e.specification), e.id]));

  let order = await prisma.toolEquipment.count();
  let created = 0;
  let updated = 0;
  // An item already in this store gets the sheet's quantity ADDED to its
  // stock (rate / unit / remark updated when the sheet has them).
  for (const it of items) {
    const k = keyOf(it.name, it.specification);
    const id = byKey.get(k);
    if (id) {
      const cur = await prisma.toolEquipment.findUnique({ where: { id }, select: { quantity: true } });
      await prisma.toolEquipment.update({
        where: { id },
        data: {
          active: true,
          quantity: it.quantity == null ? cur?.quantity ?? null : (cur?.quantity ?? 0) + it.quantity,
          ...(it.rate != null ? { rate: it.rate } : {}),
          ...(it.unit ? { unit: it.unit } : {}),
          ...(it.remark ? { remark: it.remark } : {}),
        },
      });
      updated++;
    } else {
      const row = await prisma.toolEquipment.create({ data: { ...it, code: await generateItemCode(it.name), orgNodeId, order: order++ } });
      byKey.set(k, row.id);
      created++;
    }
  }

  return NextResponse.json({ created, updated, problems: problems.slice(0, 20) });
}
