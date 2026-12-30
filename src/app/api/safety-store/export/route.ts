import { NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import fs from 'fs';
import path from 'path';
import { launchPdfBrowser } from '@/lib/pdfBrowser';
import { safetySession, safetyStoreData } from '@/lib/safetyStore';
import { STOCK_LABEL } from '@/lib/storeStock';
import { amountOf, itemRecord, PERSON_GROUP, personTotals, sizeLabel } from '@/lib/safetyStoreTypes';

type Cell = string | number | null;
/** money: two decimals; total: summed on the last row. */
type Col = { h: string; w: number; num?: boolean; money?: boolean; total?: boolean };
type Sheet = { title: string; file: string; facts: [string, string][]; cols: Col[]; rows: Cell[][]; sign?: boolean };

const COMPANY = ['VAJRA INFRATECH PTE. LTD.', 'A Subsidiary of Vajra Builders Private Limited', '(Incorporated under Company Act 2025 of Gelephu Mindfulness City)'];
const LOGO = path.join(process.cwd(), 'public', 'branding', 'logo-green.png');
const day = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '');
const nu = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
const isDay = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '');

/**
 * ?what=person&person=KIND:id  one person's PPE issue record
 * ?what=people[&kind=]         everyone with their total qty and amount
 * ?what=stock                  receive, issue and balance of every item
 * ?what=item&item=id           one item's record with the running balance
 * &from= &to= (person, people), &format=xlsx|pdf
 */
export async function GET(req: Request) {
  const s = await safetySession();
  if (s.error) return s.error;
  const q = new URL(req.url).searchParams;
  const sheet = build(await safetyStoreData(), q);
  if (!sheet) return NextResponse.json({ error: 'Nothing found to download.' }, { status: 404 });
  const pdf = q.get('format') === 'pdf';
  const body = pdf ? await toPdf(sheet) : await toExcel(sheet);
  return new NextResponse(body as any, {
    headers: {
      'Content-Type': pdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="VIPL_VCSC-2_${sheet.file}.${pdf ? 'pdf' : 'xlsx'}"`,
    },
  });
}

function build(d: Awaited<ReturnType<typeof safetyStoreData>>, q: URLSearchParams): Sheet | null {
  const from = isDay(q.get('from'));
  const to = isDay(q.get('to'));
  const period: [string, string][] = from || to ? [['Period', `${from ? day(from) : 'Start'} to ${to ? day(to) : 'today'}`]] : [];
  const sl: Col = { h: 'Sl. No.', w: 7, num: true };
  switch (q.get('what')) {
    case 'person': {
      const p = d.people.find((x) => x.id === q.get('person'));
      if (!p) return null;
      const rows = d.movements.filter((m) => m.kind === 'ISSUE' && m.personKey === p.id && (!from || m.date >= from) && (!to || m.date <= to)).reverse();
      return {
        title: 'PPE ISSUE RECORD', file: `PPE-Issue-Record_${slug(p.name)}`, sign: true,
        facts: [['Name', p.name], ['EID', p.eid ?? ''], ['Group', PERSON_GROUP[p.kind]], [p.kind === 'DRIVER' ? 'Vehicle' : 'Designation', p.detail], ...period],
        cols: [sl, { h: 'Date', w: 12 }, { h: 'Description', w: 32 }, { h: 'Size', w: 11 }, { h: 'Qty', w: 8, num: true, total: true }, { h: 'Rate', w: 12, money: true }, { h: 'Amount', w: 14, money: true, total: true }, { h: 'Remarks', w: 28 }],
        rows: rows.map((m, i) => [i + 1, day(m.date), m.description, m.size, m.quantity, m.rate, amountOf(m.quantity, m.rate), m.remarks]),
      };
    }
    case 'people': {
      const kind = q.get('kind');
      const rows = personTotals(d.people, d.movements, from, to).filter((p) => p.quantity > 0 && (!kind || p.kind === kind));
      return {
        title: 'PPE ISSUED PER PERSON', file: 'PPE-Issued-Per-Person', facts: period,
        cols: [sl, { h: 'Name', w: 28 }, { h: 'EID', w: 14 }, { h: 'Group', w: 14 }, { h: 'Designation / Vehicle', w: 28 }, { h: 'PPE issued', w: 11, num: true, total: true }, { h: 'Total amount', w: 15, money: true, total: true }, { h: 'Last issued', w: 13 }],
        rows: rows.map((p, i) => [i + 1, p.name, p.eid, PERSON_GROUP[p.kind], p.detail, p.quantity, p.amount, day(p.last)]),
      };
    }
    case 'stock':
      return {
        title: 'SAFETY STORE: RECEIVE, ISSUE AND BALANCE', file: 'Safety-Store-Balance', facts: [],
        cols: [sl, { h: 'Description', w: 30 }, { h: 'Size', w: 11 }, { h: 'Opening', w: 9, num: true }, { h: 'Received', w: 9, num: true }, { h: 'Issued', w: 9, num: true }, { h: 'Balance', w: 9, num: true }, { h: 'Min. level', w: 10, num: true }, { h: 'Status', w: 13 }, { h: 'Rate', w: 12, money: true }, { h: 'Amount', w: 14, money: true, total: true }, { h: 'Remarks', w: 24 }],
        rows: d.items.filter((i) => i.active).map((i, k) => [k + 1, i.description, i.size, i.openingQty, i.received, i.issued, i.balance, i.minStock, STOCK_LABEL[i.level], i.rate, amountOf(i.balance, i.rate), i.remarks]),
      };
    case 'item': {
      const item = d.items.find((i) => i.id === q.get('item'));
      if (!item) return null;
      return {
        title: 'SAFETY STORE: ITEM RECORD', file: `Safety-Store_${slug(`${item.description} ${item.size}`)}`,
        facts: [['Description', item.description], ['Size', sizeLabel(item.size)], ['Opening qty', String(item.openingQty)], ['Balance', String(item.balance)]],
        cols: [sl, { h: 'Date', w: 12 }, { h: 'Issued to', w: 28 }, { h: 'Receive', w: 9, num: true, total: true }, { h: 'Issue', w: 9, num: true, total: true }, { h: 'Balance', w: 9, num: true }, { h: 'Rate', w: 12, money: true }, { h: 'Amount', w: 14, money: true }, { h: 'Remarks', w: 28 }],
        rows: itemRecord(item, d.movements).map((m, i) => [i + 1, day(m.date), m.personName ?? '', m.kind === 'RECEIVE' ? m.quantity : null, m.kind === 'ISSUE' ? m.quantity : null, m.balance, m.rate, amountOf(m.quantity, m.rate), m.remarks]),
      };
    }
  }
  return null;
}

const totalsOf = (s: Sheet): Cell[] => s.cols.map((c, i) => (c.total ? Math.round(s.rows.reduce((n, r) => n + (Number(r[i]) || 0), 0) * 100) / 100 : null));

async function toExcel(s: Sheet) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(s.title.replace(/[\\/?*[\]:]/g, '').slice(0, 31), { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const n = s.cols.length;
  s.cols.forEach((c, i) => (ws.getColumn(i + 1).width = c.w));
  const line = (r: number, value: string, font: Partial<ExcelJS.Font>, horizontal: 'center' | 'left' = 'center') => {
    ws.mergeCells(r, 1, r, n);
    Object.assign(ws.getCell(r, 1), { value, font, alignment: { horizontal, vertical: 'middle' } });
  };
  const logo = wb.addImage({ base64: fs.readFileSync(LOGO).toString('base64'), extension: 'png' });
  const mid = s.cols.reduce((t, c) => t + c.w, 0) / 2;
  // The logo sits centred above the company name.
  let col = 0;
  let left = mid - 5;
  while (left > s.cols[col].w) left -= s.cols[col++].w;
  ws.addImage(logo, { tl: { col: col + left / s.cols[col].w, row: 0.1 } as any, ext: { width: 70, height: 70 } });
  ws.getRow(1).height = 58;
  line(2, COMPANY[0], { bold: true, size: 14 });
  line(3, COMPANY[1], { size: 10 });
  line(4, COMPANY[2], { size: 10 });
  line(6, s.title, { bold: true, size: 12 });
  let r = 7;
  for (const [k, v] of s.facts) line(r++, `${k}: ${v}`, { size: 11 }, 'left');
  r++;
  const border = { style: 'thin' as const, color: { argb: 'FFBBBBBB' } };
  const box = { top: border, bottom: border, left: border, right: border };
  const row = (vals: Cell[], bold = false) => {
    vals.forEach((v, i) => {
      const c = ws.getCell(r, i + 1);
      c.value = v;
      c.border = box;
      c.font = { bold };
      c.alignment = { vertical: 'top', wrapText: true, horizontal: s.cols[i].num || s.cols[i].money ? 'right' : 'left' };
      if (s.cols[i].money) c.numFmt = '#,##0.00';
    });
    return r++;
  };
  const head = row(s.cols.map((c) => c.h));
  ws.getRow(head).eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E4F22' } };
  });
  s.rows.forEach((x) => row(x));
  const totals = totalsOf(s);
  totals[1] = 'Total';
  row(totals, true);
  if (s.sign) {
    r += 2;
    ws.getCell(r, 2).value = 'Issued by: ____________________';
    ws.getCell(r, Math.max(5, n - 2)).value = 'Received by: ____________________';
  }
  ws.pageSetup.printTitlesRow = `${head}:${head}`;
  return wb.xlsx.writeBuffer();
}

async function toPdf(s: Sheet) {
  const show = (v: Cell, c: Col) => (v == null ? '' : c.money ? nu(Number(v)) : esc(String(v)));
  const cls = (c: Col) => (c.num || c.money ? ' class="r"' : '');
  const width = s.cols.reduce((n, c) => n + c.w, 0);
  const totals = totalsOf(s);
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body{font-family:Arial,Helvetica,sans-serif;font-size:10.5px;color:#111;margin:0}
  header{text-align:center;border-bottom:2px solid #1e4f22;padding-bottom:8px;margin-bottom:10px}
  header img{height:70px;display:block;margin:0 auto 4px} .co{font-size:15px;font-weight:700} header div{margin-top:2px}
  h1{font-size:13px;text-align:center;margin:0 0 8px} .facts{display:flex;flex-wrap:wrap;gap:4px 28px;margin-bottom:8px}
  table{width:100%;border-collapse:collapse;table-layout:fixed} tr{page-break-inside:avoid} thead{display:table-header-group}
  th,td{border:1px solid #bbb;padding:4px 5px;vertical-align:top;text-align:left;overflow-wrap:anywhere} th{background:#1e4f22;color:#fff}
  .r{text-align:right} .total td{font-weight:700;background:#eef4ee} .sign{display:flex;justify-content:space-between;margin-top:46px}
  </style></head><body>
  <header><img src="data:image/png;base64,${fs.readFileSync(LOGO).toString('base64')}"><div class="co">${COMPANY[0]}</div><div>${COMPANY[1]}</div><div>${COMPANY[2]}</div></header>
  <h1>${esc(s.title)}</h1>
  ${s.facts.length ? `<div class="facts">${s.facts.map(([k, v]) => `<span><b>${esc(k)}:</b> ${esc(v)}</span>`).join('')}</div>` : ''}
  <table><colgroup>${s.cols.map((c) => `<col style="width:${((c.w / width) * 100).toFixed(2)}%">`).join('')}</colgroup>
  <thead><tr>${s.cols.map((c) => `<th${cls(c)}>${esc(c.h)}</th>`).join('')}</tr></thead>
  <tbody>${s.rows.map((r) => `<tr>${r.map((v, i) => `<td${cls(s.cols[i])}>${show(v, s.cols[i])}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${s.cols.length}">Nothing recorded.</td></tr>`}
  <tr class="total">${totals.map((v, i) => `<td${cls(s.cols[i])}>${i === 1 ? 'Total' : show(v, s.cols[i])}</td>`).join('')}</tr></tbody></table>
  ${s.sign ? '<div class="sign"><span>Issued by: ______________________</span><span>Received by: ______________________</span></div>' : ''}
  </body></html>`;
  const browser = await launchPdfBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    return await page.pdf({
      format: 'A4', landscape: true, printBackground: true, margin: { top: '12mm', bottom: '14mm', left: '10mm', right: '10mm' },
      displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#666">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
    });
  } finally {
    await browser.close();
  }
}
