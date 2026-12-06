import ExcelJS from 'exceljs';
import { prisma } from '@/lib/prisma';
import { issuedQuantity } from '@/lib/toolRequisition';

// ---------------------------------------------------------------------------
// Issued register — materials issued through Work Distribution, day by day.
// ---------------------------------------------------------------------------
export type IssuedLine = {
  id: string;
  code: string | null;
  item: string;
  specification: string | null;
  qty: number;
  returned: number;
  unit: string | null;
  rate: number | null;
  amount: number;
};
export type IssuedLocation = { site: string; unit: string; project: string; lines: IssuedLine[]; total: number };
export type IssuedDay = { date: string; locations: IssuedLocation[]; total: number };

export async function issuedRegister(from: Date, to: Date): Promise<IssuedDay[]> {
  const rows = await prisma.workDistributionGroupTool.findMany({
    where: { issued: true, group: { workDistribution: { distributionDate: { gte: from, lt: to } } } },
    include: {
      tool: { select: { code: true, name: true, specification: true, unit: true, rate: true } },
      group: {
        select: {
          id: true,
          order: true,
          siteLocation: true,
          orgNode: { select: { name: true } },
          workDistribution: { select: { distributionDate: true, projectName: true } },
          sourceEntry: { select: { topic: true, linkedTopic: { select: { name: true } }, orgNode: { select: { name: true } } } },
        },
      },
    },
    orderBy: [{ group: { order: 'asc' } }, { order: 'asc' }],
  });

  const days = new Map<string, Map<string, IssuedLocation>>();
  for (const r of rows) {
    const g = r.group;
    const date = g.workDistribution.distributionDate.toISOString().slice(0, 10);
    const site = (g.sourceEntry ? g.sourceEntry.linkedTopic?.name || g.sourceEntry.topic || '' : g.siteLocation) || 'No site';
    const unit = g.sourceEntry?.orgNode?.name || g.orgNode.name;
    const qty = issuedQuantity(r) ?? 0;
    if (qty <= 0) continue;
    const rate = r.rate ?? r.tool.rate ?? null;
    if (!days.has(date)) days.set(date, new Map());
    const locs = days.get(date)!;
    const key = site.trim().toLowerCase();
    if (!locs.has(key)) locs.set(key, { site, unit, project: g.workDistribution.projectName, lines: [], total: 0 });
    const loc = locs.get(key)!;
    if (!loc.unit.split(', ').includes(unit)) loc.unit += `, ${unit}`;
    const amount = qty * (rate ?? 0);
    loc.lines.push({
      id: r.id,
      code: r.tool.code,
      item: r.tool.name,
      specification: r.tool.specification,
      qty,
      returned: r.returned ? r.quantityReturned : 0,
      unit: r.tool.unit,
      rate,
      amount,
    });
    loc.total += amount;
  }
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, locs]) => {
      const locations = [...locs.values()];
      return { date, locations, total: locations.reduce((s, l) => s + l.total, 0) };
    });
}

// ---------------------------------------------------------------------------
// Excel look (brand colours)
// ---------------------------------------------------------------------------
const FOREST = 'FF1E4F22';
const GREEN = 'FF2E7D32';
const SAND = 'FFEFE8DC';
const LIGHT = 'FFEEF6EE';
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const border: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFC9CEC6' } },
  left: { style: 'thin', color: { argb: 'FFC9CEC6' } },
  bottom: { style: 'thin', color: { argb: 'FFC9CEC6' } },
  right: { style: 'thin', color: { argb: 'FFC9CEC6' } },
};
const MONEY = '#,##0.00';
const fmtDate = (d: Date | string) =>
  new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(typeof d === 'string' ? new Date(d) : d);

function titleBlock(ws: ExcelJS.Worksheet, cols: number, company: string, title: string) {
  const t = ws.addRow([company]);
  ws.mergeCells(t.number, 1, t.number, cols);
  t.height = 24;
  t.getCell(1).font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  t.getCell(1).fill = fill(FOREST);
  t.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
  const s = ws.addRow([title]);
  ws.mergeCells(s.number, 1, s.number, cols);
  s.height = 20;
  s.getCell(1).font = { bold: true, size: 11.5, color: { argb: FOREST } };
  s.getCell(1).fill = fill(SAND);
  s.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
  ws.addRow([]);
}

function headerRow(ws: ExcelJS.Worksheet, headers: string[]) {
  const r = ws.addRow(headers);
  r.height = 20;
  r.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = fill(GREEN);
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    c.border = border;
  });
  return r;
}

function signOff(ws: ExcelJS.Worksheet, name: string) {
  ws.addRow([]);
  ws.addRow([]);
  const a = ws.addRow([name]);
  a.getCell(1).font = { bold: true };
  ws.addRow(['Store In-charge']);
  const d = ws.addRow([fmtDate(new Date())]);
  d.getCell(1).font = { color: { argb: 'FF67706A' } };
}

// ---------------------------------------------------------------------------
// "Bills submitted to Infra" — one sheet per month
// ---------------------------------------------------------------------------
type ReceiptForExport = {
  receivedOn: Date;
  supplier: string;
  invoiceNo: string | null;
  invoiceDate: Date | null;
  amount: number;
  projectSite: string | null;
  remarks: string | null;
  lines: { itemName: string; specification: string | null; quantity: number; unit: string | null }[];
};

export async function receiptsWorkbook(months: { label: string; rows: ReceiptForExport[] }[], company: string, signer: string) {
  const wb = new ExcelJS.Workbook();
  wb.creator = company;
  for (const m of months) {
    const ws = wb.addWorksheet(m.label.slice(0, 31), { views: [{ state: 'frozen', ySplit: 4, showGridLines: false }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
    ws.columns = [{ width: 7 }, { width: 32 }, { width: 22 }, { width: 15 }, { width: 22 }, { width: 44 }, { width: 26 }];
    titleBlock(ws, 7, company, `Bills submitted to Infra — ${m.label}`);
    headerRow(ws, ['Sl no', 'Supplier', 'Inv & dt', 'Amount', 'Project/site', 'Items received', 'Remarks']);
    let total = 0;
    m.rows.forEach((r, i) => {
      total += r.amount;
      const inv = [r.invoiceNo, r.invoiceDate ? `dt ${fmtDate(r.invoiceDate)}` : ''].filter(Boolean).join(' ');
      const items = r.lines.map((l) => `${l.itemName}${l.specification ? ` (${l.specification})` : ''} × ${l.quantity}${l.unit ? ' ' + l.unit : ''}`).join('; ');
      const row = ws.addRow([i + 1, r.supplier, inv, r.amount, r.projectSite ?? '', items, r.remarks ?? '']);
      row.eachCell({ includeEmpty: true }, (c, col) => {
        c.border = border;
        c.alignment = { vertical: 'top', wrapText: true, horizontal: col === 1 ? 'center' : undefined };
        if (i % 2 === 1) c.fill = fill('FFFAFBF8');
      });
      row.getCell(4).numFmt = MONEY;
    });
    if (m.rows.length === 0) {
      const e = ws.addRow(['', 'No bills recorded this month.']);
      e.getCell(2).font = { italic: true, color: { argb: 'FF8A918C' } };
    }
    const t = ws.addRow(['', 'Total', '', total]);
    t.eachCell({ includeEmpty: true }, (c, col) => {
      if (col > 7) return;
      c.font = { bold: true, color: { argb: FOREST } };
      c.fill = fill(LIGHT);
      c.border = border;
    });
    t.getCell(4).numFmt = MONEY;
    signOff(ws, signer);
  }
  return wb.xlsx.writeBuffer();
}

// ---------------------------------------------------------------------------
// "Issued details" — summary + one sheet per day
// ---------------------------------------------------------------------------
export async function issuedWorkbook(days: IssuedDay[], monthLabel: string, company: string, signer: string) {
  const wb = new ExcelJS.Workbook();
  wb.creator = company;

  // Summary
  const sum = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
  sum.columns = [{ width: 14 }, { width: 34 }, { width: 30 }, { width: 16 }];
  titleBlock(sum, 4, company, `Materials issued — ${monthLabel}`);
  headerRow(sum, ['Date', 'Location', 'Unit', 'Amount']);
  let grand = 0;
  const byLocation = new Map<string, number>();
  for (const d of days) {
    for (const l of d.locations) {
      const r = sum.addRow([fmtDate(d.date), l.site, l.unit, l.total]);
      r.eachCell((c) => (c.border = border));
      r.getCell(4).numFmt = MONEY;
      byLocation.set(l.site, (byLocation.get(l.site) ?? 0) + l.total);
    }
    grand += d.total;
  }
  const g = sum.addRow(['', 'Month total', '', grand]);
  g.eachCell({ includeEmpty: true }, (c, col) => {
    if (col > 4) return;
    c.font = { bold: true, color: { argb: FOREST } };
    c.fill = fill(LIGHT);
    c.border = border;
  });
  g.getCell(4).numFmt = MONEY;
  sum.addRow([]);
  const hl = sum.addRow(['', 'By location (month)']);
  hl.getCell(2).font = { bold: true, color: { argb: FOREST } };
  for (const [site, amt] of [...byLocation.entries()].sort((a, b) => b[1] - a[1])) {
    const r = sum.addRow(['', site, '', amt]);
    r.getCell(4).numFmt = MONEY;
  }

  // One sheet per day, like the store's own workbook.
  for (const d of days) {
    const ws = wb.addWorksheet(d.date.slice(8, 10), { views: [{ showGridLines: false }], pageSetup: { orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
    ws.columns = [{ width: 24 }, { width: 12 }, { width: 11 }, { width: 34 }, { width: 9 }, { width: 8 }, { width: 11 }, { width: 13 }, { width: 10 }];
    titleBlock(ws, 9, company, `Materials issued — ${fmtDate(d.date)}`);
    headerRow(ws, ['Location', 'Date', 'Code', 'Items', 'Qty', 'Unit', 'Rate', 'Amount', 'Returned']);
    for (const loc of d.locations) {
      const first = ws.rowCount + 1;
      loc.lines.forEach((l, i) => {
        const r = ws.addRow([
          i === 0 ? loc.site : '',
          i === 0 ? fmtDate(d.date) : '',
          l.code ?? '',
          `${l.item}${l.specification ? ` ${l.specification}` : ''}`,
          l.qty,
          l.unit ?? '',
          l.rate,
          l.amount,
          l.returned || '',
        ]);
        r.eachCell({ includeEmpty: true }, (c) => {
          c.border = border;
          c.alignment = { vertical: 'top', wrapText: true };
        });
        r.getCell(7).numFmt = MONEY;
        r.getCell(8).numFmt = MONEY;
      });
      const last = ws.rowCount;
      if (last > first) {
        ws.mergeCells(first, 1, last, 1);
        ws.mergeCells(first, 2, last, 2);
      }
      ws.getCell(first, 1).font = { bold: true, color: { argb: FOREST } };
      ws.getCell(first, 1).alignment = { vertical: 'middle', wrapText: true };
      ws.getCell(first, 2).alignment = { vertical: 'middle', horizontal: 'center' };
      const t = ws.addRow(['', '', '', 'Total', '', '', '', loc.total, '']);
      t.eachCell({ includeEmpty: true }, (c, col) => {
        if (col > 9) return;
        c.font = { bold: true };
        c.fill = fill(LIGHT);
        c.border = border;
      });
      t.getCell(8).numFmt = MONEY;
    }
    ws.addRow([]);
    for (const loc of d.locations) {
      const r = ws.addRow(['', '', '', loc.site, '', '', '', loc.total]);
      r.getCell(4).font = { bold: true };
      r.getCell(8).numFmt = MONEY;
    }
    const dt = ws.addRow(['', '', '', 'Day total', '', '', '', d.total]);
    dt.getCell(4).font = { bold: true, color: { argb: FOREST } };
    dt.getCell(8).font = { bold: true, color: { argb: FOREST } };
    dt.getCell(8).numFmt = MONEY;
    signOff(ws, signer);
  }
  if (days.length === 0) {
    const r = sum.addRow(['', 'No materials were issued this month.']);
    r.getCell(2).font = { italic: true, color: { argb: 'FF8A918C' } };
  }
  return wb.xlsx.writeBuffer();
}

export async function companyName() {
  const brand = await prisma.brandSettings.findUnique({ where: { id: 1 } });
  return brand?.companyName || 'Vajra Builders Pvt. Ltd.';
}

export const xlsxResponseHeaders = (filename: string) => ({
  'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'Content-Disposition': `attachment; filename="${filename}"`,
});
