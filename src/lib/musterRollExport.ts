import ExcelJS from 'exceljs';
import { mrCategoryTitle, monthLabel, amountInWords, HC_RATE } from './musterRoll';
import type { MusterRollView, Signer } from './musterRollData';

type SignatureImage = { data: Buffer; ext: 'png' | 'jpeg' } | null;

const FONT = 'Garamond';
const thin = { style: 'thin' as const, color: { argb: 'FF000000' } };
const BOX = { top: thin, left: thin, bottom: thin, right: thin };
const BLUE = 'FFCFE2F3';
const HEAD = 'FFEFEFEF';

const COLS = [
  { h: 'Sl.#', w: 6 },
  { h: 'Name', w: 26 },
  { h: 'Account #', w: 14 },
  { h: 'CID Number', w: 15 },
  { h: 'TPN', w: 11 },
  { h: 'Category', w: 20 },
  { h: 'Regular Wage', w: 10 },
  { h: 'Over time', w: 10 },
  { h: 'Total', w: 9 },
  { h: 'Rate\n(Nu.)', w: 9 },
  { h: 'LP and Absent Fine', w: 12 },
  { h: 'Amount (Nu.)', w: 13 },
  { h: 'Advance', w: 11 },
  { h: 'Rental Charges', w: 11 },
  { h: 'HC\n(1%)', w: 10 },
  { h: 'Net Amount (Nu.)', w: 14 },
  { h: 'Remarks', w: 34 },
];
const LAST = COLS.length; // 17 = Q

/** Muster Roll workbook in the company's "MUSTER ROLL FORM" layout (no TDS column). */
export async function musterRollWorkbook(
  mr: MusterRollView,
  opts: { companyName: string; siteLabel: string; siteKey: string; signatures: { prepared: SignatureImage; verified: SignatureImage; approved: SignatureImage } }
) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Vajra BuildFlow';
  const ws = wb.addWorksheet(monthLabel(mr.month).split(' ')[0], {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } },
  });
  ws.columns = COLS.map((c) => ({ width: c.w }));
  const font = (extra: Partial<ExcelJS.Font> = {}): Partial<ExcelJS.Font> => ({ name: FONT, size: 12, ...extra });

  let r = 1;
  const banner = (text: string, f: Partial<ExcelJS.Font>, align: 'center' | 'left' = 'center', fillArgb?: string) => {
    ws.mergeCells(r, 1, r, LAST);
    const c = ws.getCell(r, 1);
    c.value = text;
    c.font = font(f);
    c.alignment = { horizontal: align, vertical: 'middle' };
    if (fillArgb) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
    r += 1;
  };
  const infra = opts.siteKey === 'vcsc2';
  banner(infra ? 'VAJRA INFRATECH PTE. LTD.' : opts.companyName.toUpperCase(), { bold: true });
  if (infra) {
    banner('Company Registration Number/UEN: A2601433Z', {});
    banner('(Incorporated under the Company Act 2025 of Gelephu Mindfulness City, Bhutan)', { size: 11 });
  }
  r += 1;
  banner('MUSTER ROLL FORM', { bold: true, size: 11 });
  banner(`VIPL_${opts.siteLabel}_FSS_FRM_MusterRollForm`, { italic: true, size: 11 });
  banner(`Name of the Project: ${opts.siteLabel.replace(/-2$/, ' II').replace(/-1$/, ' I')}`, { bold: true }, 'left');
  banner(`Title: Muster Roll Payment for the month of ${monthLabel(mr.month).replace(' ', ', ')}`, { bold: true }, 'left');
  banner(`Category:- ${mrCategoryTitle(mr.category)}`, { bold: true });

  // Header
  const head = ws.getRow(r);
  COLS.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.h;
    cell.font = font({ bold: true });
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = BOX;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEAD } };
  });
  head.height = 34;
  ws.views = [{ state: 'frozen', ySplit: r, xSplit: 2 }];
  r += 1;

  const firstData = r;
  mr.rows.forEach((row, i) => {
    const x = ws.getRow(r);
    const vals: (string | number | null)[] = [
      i + 1,
      row.name,
      row.accountNumber,
      row.cidNumber,
      row.tpn,
      row.designation,
      row.regular,
      row.overtime,
      row.total,
      row.rate,
      row.fine || null,
      row.amount,
      row.advance || null,
      row.rental || null,
      row.hc,
      row.net,
      [row.remarks, row.fineDays ? `Fine: ${row.lpCount} LP, ${row.absentCount} absent` : ''].filter(Boolean).join(' · ') || null,
    ];
    vals.forEach((v, c) => {
      const cell = x.getCell(c + 1);
      cell.value = v;
      cell.font = font();
      cell.border = BOX;
      cell.alignment = { horizontal: c === 1 || c === 5 || c === 16 ? 'left' : 'center', vertical: 'middle', wrapText: c === 16 };
      if (c >= 6 && c <= 8) cell.numFmt = '0.00';
      if (c >= 9 && c <= 15) cell.numFmt = '#,##0.00';
      if (c === 2 || c === 3 || c === 4) cell.numFmt = '@';
    });
    r += 1;
  });
  if (mr.rows.length === 0) {
    ws.mergeCells(r, 1, r, LAST);
    ws.getCell(r, 1).value = 'No one in this category.';
    ws.getCell(r, 1).font = font({ italic: true });
    r += 1;
  }

  // Totals block (merged label K:L, value M:P like the form)
  const t = mr.totals;
  const lines: [string, number][] = [
    ['Grand Total', t.amount],
    [`HC Deducted (${HC_RATE * 100}%)`, t.hc],
    ['Advance', t.advance],
    ['Rental Charges', t.rental],
    ['Net Payable', t.net],
  ];
  const totalsTop = r;
  for (const [label, value] of lines) {
    ws.mergeCells(r, 11, r, 12);
    ws.mergeCells(r, 13, r, 16);
    const l = ws.getCell(r, 11);
    l.value = label;
    l.font = font({ bold: true });
    l.alignment = { horizontal: 'center' };
    l.border = BOX;
    const v = ws.getCell(r, 13);
    v.value = value;
    v.numFmt = '#,##0.00';
    v.font = font({ bold: label === 'Net Payable' });
    v.alignment = { horizontal: 'center' };
    v.border = BOX;
    r += 1;
  }
  ws.mergeCells(totalsTop, 1, r - 1, 10);
  void firstData;

  banner(amountInWords(t.net), { bold: true, italic: true }, 'center', BLUE);
  r += 1;

  // Signatures: Prepared (B:C), Verified (F:H), Approved (K:P)
  const blocks: { title: string; from: number; to: number; signer: Signer; img: SignatureImage; fallback: string }[] = [
    { title: 'Prepared by:', from: 2, to: 3, signer: mr.prepared, img: opts.signatures.prepared, fallback: 'HR & Admin' },
    { title: 'Verified by:', from: 6, to: 8, signer: mr.verified, img: opts.signatures.verified, fallback: 'Project Engineer' },
    { title: 'Approved for payment by:', from: 11, to: 16, signer: mr.approved, img: opts.signatures.approved, fallback: 'Director' },
  ];
  const titleRow = r;
  const sigTop = r + 1;
  const nameRow = r + 6;
  for (const b of blocks) {
    ws.mergeCells(titleRow, b.from, titleRow, b.to);
    const tc = ws.getCell(titleRow, b.from);
    tc.value = b.title;
    tc.font = font();
    tc.alignment = { horizontal: 'center' };
    if (b.img && b.signer) {
      const id = wb.addImage({ buffer: b.img.data as any, extension: b.img.ext });
      ws.addImage(id, { tl: { col: b.from - 1 + 0.15, row: sigTop - 1 + 0.3 }, ext: { width: 150, height: 70 } });
    } else if (b.signer) {
      ws.mergeCells(sigTop + 2, b.from, sigTop + 2, b.to);
      const c = ws.getCell(sigTop + 2, b.from);
      c.value = '(signed electronically)';
      c.font = font({ italic: true, size: 10, color: { argb: 'FF595959' } });
      c.alignment = { horizontal: 'center' };
    }
    ws.mergeCells(nameRow, b.from, nameRow, b.to);
    const n = ws.getCell(nameRow, b.from);
    n.value = b.signer?.name ?? '';
    n.font = font({ bold: !!b.signer });
    n.alignment = { horizontal: 'center' };
    ws.mergeCells(nameRow + 1, b.from, nameRow + 1, b.to);
    const d = ws.getCell(nameRow + 1, b.from);
    d.value = b.signer ? b.signer.designation || b.fallback : b.fallback;
    d.font = font();
    d.alignment = { horizontal: 'center' };
    if (b.signer) {
      ws.mergeCells(nameRow + 2, b.from, nameRow + 2, b.to);
      const dt = ws.getCell(nameRow + 2, b.from);
      dt.value = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Thimphu' }).format(new Date(b.signer.at));
      dt.font = font({ size: 10, color: { argb: 'FF595959' } });
      dt.alignment = { horizontal: 'center' };
    }
  }
  return wb;
}
