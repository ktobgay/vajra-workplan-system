import ExcelJS from 'exceljs';
import fs from 'fs';
import path from 'path';
import { launchPdfBrowser } from '@/lib/pdfBrowser';

/** A Vajra InfraTech list with the company heading, as Excel (one tab each) or PDF (one after the other). */
export type Cell = string | number | null;
/** money: two decimals; total: summed on the last row. */
export type Col = { h: string; w: number; num?: boolean; money?: boolean; total?: boolean };
/** A heading or subtotal row is left out of the totals. */
export type Row = Cell[] | { cells: Cell[]; style: 'heading' | 'bold' };
export type Sheet = { title: string; file: string; tab?: string; facts: [string, string][]; cols: Col[]; rows: Row[]; sign?: string[]; notes?: string[] };

const COMPANY = ['VAJRA INFRATECH PTE. LTD.', 'A Subsidiary of Vajra Builders Private Limited', '(Incorporated under Company Act 2025 of Gelephu Mindfulness City)'];
const LOGO = path.join(process.cwd(), 'public', 'branding', 'logo-green.png');
const nu = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const day = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '');
export const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');

const parts = (r: Row) => (Array.isArray(r) ? { cells: r, style: null } : r);
function totalsOf(s: Sheet): Cell[] | null {
  if (!s.cols.some((c) => c.total)) return null;
  const plain = s.rows.filter((r): r is Cell[] => Array.isArray(r));
  const t: Cell[] = s.cols.map((c, i) => (c.total ? Math.round(plain.reduce((n, r) => n + (Number(r[i]) || 0), 0) * 100) / 100 : null));
  t[1] = 'Total';
  return t;
}

export async function sheetsToExcel(sheets: Sheet[]) {
  const wb = new ExcelJS.Workbook();
  const logo = wb.addImage({ base64: fs.readFileSync(LOGO).toString('base64'), extension: 'png' });
  for (const s of sheets) addTab(wb, logo, s);
  return wb.xlsx.writeBuffer();
}

function addTab(wb: ExcelJS.Workbook, logo: number, s: Sheet) {
  const ws = wb.addWorksheet((s.tab ?? s.title).replace(/[\\/?*[\]:]/g, '').slice(0, 31), { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const n = s.cols.length;
  s.cols.forEach((c, i) => (ws.getColumn(i + 1).width = c.w));
  const line = (r: number, value: string, font: Partial<ExcelJS.Font>, horizontal: 'center' | 'left' = 'center') => {
    ws.mergeCells(r, 1, r, n);
    Object.assign(ws.getCell(r, 1), { value, font, alignment: { horizontal, vertical: 'middle' } });
  };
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
  const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } });
  const row = (vals: Cell[], bold = false, back = '') => {
    vals.forEach((v, i) => {
      const c = ws.getCell(r, i + 1);
      c.value = v;
      c.border = box;
      c.font = { bold };
      if (back) c.fill = fill(back);
      c.alignment = { vertical: 'top', wrapText: true, horizontal: s.cols[i].num || s.cols[i].money ? 'right' : 'left' };
      if (s.cols[i].money) c.numFmt = '#,##0.00';
    });
    return r++;
  };
  const head = row(s.cols.map((c) => c.h));
  ws.getRow(head).eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = fill('FF1E4F22');
  });
  for (const x of s.rows) {
    const { cells, style } = parts(x);
    row(cells, !!style, style === 'heading' ? 'FFEEF4EE' : '');
  }
  const totals = totalsOf(s);
  if (totals) row(totals, true);
  for (const note of s.notes ?? []) line(++r, note, { italic: true, size: 10 }, 'left');
  if (s.sign) {
    r += 2;
    const at = (k: number) => (s.sign!.length === 2 ? (k ? Math.max(5, n - 2) : 2) : 2 + Math.floor((k * (n - 2)) / Math.max(1, s.sign!.length - 1)));
    s.sign.forEach((who, k) => (ws.getCell(r, at(k)).value = `${who}: ____________________`));
  }
  ws.pageSetup.printTitlesRow = `${head}:${head}`;
}

export async function sheetsToPdf(sheets: Sheet[]) {
  const logo = fs.readFileSync(LOGO).toString('base64');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body{font-family:Arial,Helvetica,sans-serif;font-size:10.5px;color:#111;margin:0}
  section+section{page-break-before:always}
  header{text-align:center;border-bottom:2px solid #1e4f22;padding-bottom:8px;margin-bottom:10px}
  header img{height:70px;display:block;margin:0 auto 4px} .co{font-size:15px;font-weight:700} header div{margin-top:2px}
  h1{font-size:13px;text-align:center;margin:0 0 8px} .facts{display:flex;flex-wrap:wrap;gap:4px 28px;margin-bottom:8px}
  table{width:100%;border-collapse:collapse;table-layout:fixed} tr{page-break-inside:avoid} thead{display:table-header-group}
  th,td{border:1px solid #bbb;padding:4px 5px;vertical-align:top;text-align:left;overflow-wrap:anywhere} th{background:#1e4f22;color:#fff}
  .r{text-align:right} .bold td{font-weight:700} .heading td,.total td{font-weight:700;background:#eef4ee} .heading{page-break-after:avoid}
  .note{margin:6px 0 0;font-style:italic} .sign{display:flex;justify-content:space-between;margin-top:46px;page-break-inside:avoid}
  </style></head><body>${sheets.map((s) => section(s, logo)).join('')}</body></html>`;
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

function section(s: Sheet, logo: string) {
  const show = (v: Cell, c: Col) => (v == null ? '' : c.money && typeof v === 'number' ? nu(v) : esc(String(v)));
  const cls = (c: Col) => (c.num || c.money ? ' class="r"' : '');
  const width = s.cols.reduce((n, c) => n + c.w, 0);
  const tr = (cells: Cell[], style: string) => `<tr${style ? ` class="${style}"` : ''}>${cells.map((v, i) => `<td${cls(s.cols[i])}>${show(v, s.cols[i])}</td>`).join('')}</tr>`;
  const totals = totalsOf(s);
  return `<section>
  <header><img src="data:image/png;base64,${logo}"><div class="co">${COMPANY[0]}</div><div>${COMPANY[1]}</div><div>${COMPANY[2]}</div></header>
  <h1>${esc(s.title)}</h1>
  ${s.facts.length ? `<div class="facts">${s.facts.map(([k, v]) => `<span><b>${esc(k)}:</b> ${esc(v)}</span>`).join('')}</div>` : ''}
  <table><colgroup>${s.cols.map((c) => `<col style="width:${((c.w / width) * 100).toFixed(2)}%">`).join('')}</colgroup>
  <thead><tr>${s.cols.map((c) => `<th${cls(c)}>${esc(c.h)}</th>`).join('')}</tr></thead>
  <tbody>${s.rows.map((r) => tr(parts(r).cells, parts(r).style ?? '')).join('') || `<tr><td colspan="${s.cols.length}">Nothing recorded.</td></tr>`}
  ${totals ? tr(totals, 'total') : ''}</tbody></table>
  ${(s.notes ?? []).map((n) => `<p class="note">${esc(n)}</p>`).join('')}
  ${s.sign ? `<div class="sign">${s.sign.map((w) => `<span>${esc(w)}: ______________________</span>`).join('')}</div>` : ''}
  </section>`;
}
