import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import ExcelJS from 'exceljs';
import fs from 'fs';
import path from 'path';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { siteLogoTone } from '@/lib/sites';
import { ensureItemCodes } from '@/lib/itemCode';
import { launchPdfBrowser } from '@/lib/pdfBrowser';
import { oldSafetyNodeIds } from '@/lib/safetyStore';

type Item = {
  code: string | null;
  name: string;
  specification: string | null;
  quantity: number | null;
  unit: string | null;
  minStock: number | null;
  rate: number | null;
  remark: string | null;
  active: boolean;
};

const nu = (n: number | null) => (n == null ? '' : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const num = (n: number | null) => (n == null ? '' : String(n));
const amountOf = (i: Item) => (i.rate != null && i.quantity != null ? i.rate * i.quantity : null);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * Store & Procurement items from Master Data.
 * ?format=xlsx|pdf  &store=<unit id>|all  &inactive=1 to include deactivated items
 * &remark=<text> for only the items with that remark (case and spaces ignored),
 * or remark=__none__ for items with no remark.
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const format = sp.get('format') === 'pdf' ? 'pdf' : 'xlsx';
  const storeParam = sp.get('store') || 'all';
  const withInactive = sp.get('inactive') === '1';
  const remarkParam = (sp.get('remark') || '').trim();
  const normRemark = (s: string | null) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const remarkWanted = remarkParam === '__none__' ? '' : normRemark(remarkParam);

  const section = await prisma.orgNode.findFirst({ where: { name: 'Store & Procurement Section' }, select: { id: true } });
  const units = section ? await prisma.orgNode.findMany({ where: { parentId: section.id, id: { notIn: await oldSafetyNodeIds() } }, orderBy: { order: 'asc' }, select: { id: true, name: true } }) : [];
  const stores = storeParam === 'all' ? units : units.filter((u) => u.id === storeParam);
  if (stores.length === 0) return NextResponse.json({ error: 'Store not found' }, { status: 404 });

  await ensureItemCodes();
  const items = await prisma.toolEquipment.findMany({
    where: { orgNodeId: { in: stores.map((s) => s.id) }, ...(withInactive ? {} : { active: true }) },
    orderBy: [{ order: 'asc' }, { name: 'asc' }],
  });
  const picked = remarkParam ? items.filter((i) => normRemark(i.remark) === remarkWanted) : items;
  let groups = stores.map((s) => {
    const list: Item[] = picked.filter((i) => i.orgNodeId === s.id).sort((a, b) => Number(b.active) - Number(a.active));
    return { store: s.name, items: list, total: list.reduce((n, i) => n + (amountOf(i) ?? 0), 0) };
  });
  // With a remark chosen, leave out stores that have none of those items.
  if (remarkParam && groups.length > 1) {
    groups = groups.filter((g) => g.items.length > 0);
    if (groups.length === 0) return NextResponse.json({ error: 'No items with that remark.' }, { status: 404 });
  }
  const remarkLabel = !remarkParam ? '' : remarkParam === '__none__' ? 'No remark' : remarkParam.replace(/\s+/g, ' ');
  const grand = groups.reduce((n, g) => n + g.total, 0);
  const prefix = currentSite() === 'vcsc1' ? 'VBPL' : 'VIPL';
  const label = stores.length === 1 ? stores[0].name.replace(/[^A-Za-z0-9]+/g, '-') : 'All-Stores';
  const today = new Date().toLocaleDateString('en-GB');
  const file = `${prefix}_Store-Procurement_${label}${remarkLabel ? `_${remarkLabel.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}` : ''}`;
  const remarkNote = remarkLabel ? ` — Remark: ${remarkLabel}` : '';

  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    const sheets = groups.length > 1 ? [{ name: 'All stores', groups }, ...groups.map((g) => ({ name: g.store, groups: [g] }))] : [{ name: groups[0].store, groups }];
    for (const sh of sheets) {
      const ws = wb.addWorksheet(sh.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
      const cols = ['Sl. No.', 'Code', 'Item Name', 'Specification', 'Quantity', 'Unit', 'Min. level', 'Rate', 'Amount', 'Remark'];
      if (sh.groups.length > 1) cols.splice(1, 0, 'Store');
      if (withInactive) cols.push('Status');
      ws.addRow([`${sh.groups.length > 1 ? 'Store & Procurement — all stores' : `Store & Procurement — ${sh.groups[0].store}`}${remarkNote} (as on ${today})`]).font = { bold: true, size: 13 };
      const head = ws.addRow(cols);
      head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      head.eachCell((c) => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3A5F' } }));
      let sl = 0;
      for (const g of sh.groups)
        for (const i of g.items) {
          const vals: (string | number | null)[] = [++sl, i.code ?? '', i.name, i.specification ?? '', i.quantity, i.unit ?? '', i.minStock, i.rate, amountOf(i), i.remark ?? ''];
          if (sh.groups.length > 1) vals.splice(1, 0, g.store);
          if (withInactive) vals.push(i.active ? 'Active' : 'Inactive');
          const r = ws.addRow(vals);
          if (!i.active) r.font = { color: { argb: 'FF888888' } };
        }
      const totalRow = ws.addRow([]);
      const amountCol = cols.indexOf('Amount') + 1;
      totalRow.getCell(amountCol - 1).value = 'Total';
      totalRow.getCell(amountCol).value = sh.groups.reduce((n, g) => n + g.total, 0);
      totalRow.font = { bold: true };
      const widths: Record<string, number> = { 'Sl. No.': 7, Store: 20, Code: 10, 'Item Name': 30, Specification: 26, Quantity: 10, Unit: 8, 'Min. level': 10, Rate: 12, Amount: 14, Remark: 28, Status: 10 };
      cols.forEach((c, k) => {
        ws.getColumn(k + 1).width = widths[c];
        if (['Rate', 'Amount'].includes(c)) ws.getColumn(k + 1).numFmt = '#,##0.00';
      });
      ws.views = [{ state: 'frozen', ySplit: 2 }];
    }
    const buf = await wb.xlsx.writeBuffer();
    return new NextResponse(buf as ArrayBuffer, {
      headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${file}.xlsx"` },
    });
  }

  // PDF
  const brand = await prisma.brandSettings.findUnique({ where: { id: 1 } });
  let logo = '';
  try {
    const p = path.join(process.cwd(), 'public', 'branding', `logo-${siteLogoTone(currentSite())}.png`);
    if (fs.existsSync(p)) logo = `<img class="logo" src="data:image/png;base64,${fs.readFileSync(p).toString('base64')}" />`;
  } catch {}
  const body = groups
    .map((g) => {
      const rows = g.items
        .map(
          (i, k) => `<tr class="${i.active ? '' : 'off'}"><td class="c">${k + 1}</td><td>${esc(i.code ?? '')}</td><td>${esc(i.name)}${i.active ? '' : ' <em>(inactive)</em>'}</td><td>${esc(i.specification ?? '')}</td><td class="r">${num(i.quantity)}</td><td>${esc(i.unit ?? '')}</td><td class="r">${num(i.minStock)}</td><td class="r">${nu(i.rate)}</td><td class="r">${nu(amountOf(i))}</td><td>${esc(i.remark ?? '')}</td></tr>`
        )
        .join('');
      return `<h2>${esc(g.store)} <span>${g.items.length} item${g.items.length === 1 ? '' : 's'}</span></h2>
<table><colgroup><col style="width:4%"><col style="width:8%"><col style="width:20%"><col style="width:17%"><col style="width:6%"><col style="width:6%"><col style="width:6%"><col style="width:9%"><col style="width:10%"><col style="width:14%"></colgroup><thead><tr><th>Sl.</th><th>Code</th><th>Item Name</th><th>Specification</th><th>Qty</th><th>Unit</th><th>Min.</th><th>Rate</th><th>Amount</th><th>Remark</th></tr></thead>
<tbody>${rows || '<tr><td colspan="10" class="c">No items</td></tr>'}
<tr class="total"><td colspan="8" class="r">Total</td><td class="r">${nu(g.total)}</td><td></td></tr></tbody></table>`;
    })
    .join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body{font-family:Arial,Helvetica,sans-serif;font-size:10px;color:#111;margin:0}
  header{display:flex;align-items:center;gap:12px;border-bottom:2px solid #1f3a5f;padding-bottom:8px;margin-bottom:10px}
  .logo{height:42px} .co{font-size:14px;font-weight:700} .ti{font-size:12px;margin-top:2px} .dt{margin-left:auto;font-size:10px;color:#555}
  h2{font-size:12px;margin:14px 0 4px;color:#1f3a5f} h2 span{font-weight:400;color:#666;font-size:10px}
  table{width:100%;border-collapse:collapse;page-break-inside:auto} tr{page-break-inside:avoid}
  th,td{border:1px solid #bbb;padding:3px 4px;vertical-align:top} th{background:#1f3a5f;color:#fff;font-weight:600}
  thead{display:table-header-group} tr.total td{font-weight:700;background:#f1f4f8} tr.total{break-inside:avoid}
  .r{text-align:right;white-space:nowrap} .c{text-align:center} .off td{color:#888}
  .grand{margin-top:10px;text-align:right;font-size:12px;font-weight:700}
  </style></head><body>
  <header>${logo}<div><div class="co">${esc(brand?.companyName ?? '')}</div><div class="ti">Store &amp; Procurement — ${stores.length === 1 ? esc(stores[0].name) : 'all stores'}${esc(remarkNote)}</div></div><div class="dt">As on ${today}</div></header>
  ${body}
  ${groups.length > 1 ? `<div class="grand">Grand total: Nu. ${nu(grand)}</div>` : ''}
  </body></html>`;

  const browser = await launchPdfBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    const pdf = await page.pdf({
      format: 'A4',
      landscape: true,
      printBackground: true,
      margin: { top: '12mm', bottom: '14mm', left: '10mm', right: '10mm' },
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#666">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
    });
    return new NextResponse(pdf as any, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${file}.pdf"` } });
  } finally {
    await browser.close();
  }
}
