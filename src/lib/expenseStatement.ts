import ExcelJS from 'exceljs';
import { overrideFor } from '@/lib/access';
import { prisma } from './prisma';
import { getWeeklyExpenseTree, type ExpenseNode, type ExpenseTotals } from './weeklyExpense';

// ---------------------------------------------------------------------------
// Expense Statement — the company's own statement layout:
//   Sl | Unit | Sites/Project | Description of Work | Labour | Material | LC+MC | Total
// for a day, a week (Mon–Sun, kept inside its month like the paper statement's
// "Week 1 (1st – 6th)"), a month or a year. Built from the same live Work
// Distribution figures as the dashboard.
// ---------------------------------------------------------------------------

export type Period = 'day' | 'week' | 'month' | 'year';
export type StatementRange = { period: Period; from: Date; to: Date; label: string; prev: string; next: string; anchor: string };

export type StatementLine = { description: string; lc: number; mc: number; total: number };
export type StatementSite = { site: string; lines: StatementLine[]; total: number };
export type StatementItem =
  | { kind: 'heading'; id: string; name: string; type: string; depth: number; ancestorIds: string[]; total: ExpenseTotals }
  | { kind: 'unit'; id: string; name: string; type: string; ownSites: boolean; ancestorIds: string[]; sites: StatementSite[]; total: ExpenseTotals };
export type Statement = { range: StatementRange; items: StatementItem[]; total: ExpenseTotals };

const DAY = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function ordinal(n: number) {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${s}`;
}

/** The Mon–Sun week containing `d`, clipped to d's month, and its number in that month. */
export function monthWeek(d: Date) {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const dow = (d.getUTCDay() + 6) % 7; // Mon = 0
  const monthStart = utc(y, m, 1);
  const monthEnd = utc(y, m + 1, 0);
  const start = new Date(Math.max(d.getTime() - dow * DAY, monthStart.getTime()));
  const end = new Date(Math.min(d.getTime() + (6 - dow) * DAY, monthEnd.getTime()));
  const firstSunday = 1 + ((7 - monthStart.getUTCDay()) % 7);
  const n = start.getUTCDate() <= firstSunday ? 1 : 1 + Math.ceil((start.getUTCDate() - firstSunday) / 7);
  return { start, end, n };
}

export const weekLabel = (w: { start: Date; end: Date; n: number }) =>
  `Week ${w.n} (${ordinal(w.start.getUTCDate())} – ${ordinal(w.end.getUTCDate())} ${MONTHS[w.start.getUTCMonth()]} ${w.start.getUTCFullYear()})`;

/** period + anchor ('YYYY-MM-DD', 'YYYY-MM' or 'YYYY') → the date range, its label and the neighbouring anchors. */
export function statementRange(periodRaw: string | null, anchorRaw: string | null): StatementRange {
  const period: Period = periodRaw === 'day' || periodRaw === 'month' || periodRaw === 'year' ? periodRaw : 'week';
  const now = new Date();
  const today = utc(now.getFullYear(), now.getMonth(), now.getDate());
  const a = anchorRaw ?? '';

  if (period === 'year') {
    const y = /^\d{4}/.test(a) ? Number(a.slice(0, 4)) : today.getUTCFullYear();
    return { period, from: utc(y, 0, 1), to: utc(y + 1, 0, 1), label: `Year ${y}`, prev: String(y - 1), next: String(y + 1), anchor: String(y) };
  }
  if (period === 'month') {
    const m = /^(\d{4})-(\d{2})/.exec(a);
    const y = m ? Number(m[1]) : today.getUTCFullYear();
    const mo = m ? Number(m[2]) - 1 : today.getUTCMonth();
    const ym = (d: Date) => iso(d).slice(0, 7);
    return {
      period,
      from: utc(y, mo, 1),
      to: utc(y, mo + 1, 1),
      label: `${MONTHS_LONG[mo]} ${y}`,
      prev: ym(utc(y, mo - 1, 1)),
      next: ym(utc(y, mo + 1, 1)),
      anchor: ym(utc(y, mo, 1)),
    };
  }
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(a) ? new Date(`${a}T00:00:00.000Z`) : today;
  const d = Number.isNaN(parsed.getTime()) ? today : parsed;
  if (period === 'day') {
    return {
      period,
      from: d,
      to: new Date(d.getTime() + DAY),
      label: `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`,
      prev: iso(new Date(d.getTime() - DAY)),
      next: iso(new Date(d.getTime() + DAY)),
      anchor: iso(d),
    };
  }
  const w = monthWeek(d);
  return {
    period,
    from: w.start,
    to: new Date(w.end.getTime() + DAY),
    label: weekLabel(w),
    prev: iso(new Date(w.start.getTime() - DAY)),
    next: iso(new Date(w.end.getTime() + DAY)),
    anchor: iso(w.start),
  };
}

/**
 * Who sees what: Admin/Director the whole company; any other division,
 * section or unit head the node(s) they head and everything beneath them.
 * null = refused (heads nothing).
 */
export async function statementScope(user: { id: string; role: string }) {
  // Access Control: Block shuts it; Allow shows the whole company.
  const set = await overrideFor(user.id, 'dashboard');
  if (set === false) return null;
  if (set === true || user.role === 'ADMIN' || user.role === 'DIRECTOR') return { rootIds: undefined, names: [] as string[] };
  const headed = await prisma.orgNode.findMany({ where: { heads: { some: { userId: user.id } } }, select: { id: true, name: true }, orderBy: { order: 'asc' } });
  if (headed.length === 0) return null;
  return { rootIds: headed.map((n) => n.id), names: headed.map((n) => n.name) };
}

const zero = (): ExpenseTotals => ({ lc: 0, mc: 0, total: 0 });

export async function buildStatement(range: StatementRange, rootIds: string[] | undefined, opts: { keepEmpty?: boolean; nodeId?: string } = {}): Promise<Statement> {
  // The tree helper takes an inclusive end.
  const { tree } = await getWeeklyExpenseTree(range.from, new Date(range.to.getTime() - 1), rootIds, { keepEmpty: opts.keepEmpty });
  const items: StatementItem[] = [];

  const sitesOf = (n: ExpenseNode): StatementSite[] => {
    const bySite = new Map<string, StatementSite>();
    for (const r of n.ownRows) {
      const key = r.siteLocation.trim().toLowerCase();
      if (!bySite.has(key)) bySite.set(key, { site: r.siteLocation, lines: [], total: 0 });
      const s = bySite.get(key)!;
      s.lines.push({ description: r.description, lc: r.lc, mc: r.mc, total: r.total });
      s.total += r.total;
    }
    const sites = [...bySite.values()].sort((a, b) => b.total - a.total);
    sites.forEach((s) => s.lines.sort((a, b) => b.total - a.total));
    return sites;
  };

  const walk = (n: ExpenseNode, depth: number, ancestors: string[]) => {
    const ancestorIds = [...ancestors, n.id];
    if (n.children.length === 0) {
      items.push({ kind: 'unit', id: n.id, name: n.name, type: n.type, ownSites: false, ancestorIds, sites: sitesOf(n), total: n.ownTotal });
      return;
    }
    items.push({ kind: 'heading', id: n.id, name: n.name, type: n.type, depth, ancestorIds, total: n.rollupTotal });
    if (n.ownRows.length > 0) items.push({ kind: 'unit', id: `${n.id}-own`, name: n.name, type: n.type, ownSites: true, ancestorIds, sites: sitesOf(n), total: n.ownTotal });
    n.children.forEach((c) => walk(c, depth + 1, ancestorIds));
  };
  tree.forEach((n) => walk(n, 0, []));

  let out = opts.nodeId ? items.filter((i) => i.ancestorIds.includes(opts.nodeId!)) : items;
  // A heading with nothing under it (after filtering) is noise.
  out = out.filter((it, idx) => it.kind === 'unit' || out.slice(idx + 1).some((x) => x.kind === 'unit' && x.ancestorIds.includes(it.id)));
  const total = out.reduce((t, i) => (i.kind === 'unit' ? { lc: t.lc + i.total.lc, mc: t.mc + i.total.mc, total: t.total + i.total.total } : t), zero());
  return { range, items: out, total };
}

// ---------------------------------------------------------------------------
// Excel — same look as the paper statement: gold header, grey figures,
// light-yellow total row. A month export adds a sheet per week; a year export
// a sheet per month.
// ---------------------------------------------------------------------------
const GOLD = 'FFBF9000';
const GREY = 'FFD9D9D9';
const CREAM = 'FFFFF2CC';
const HEAD_BG = 'FFF3EAD3';
const NU = '"Nu."#,##0.00;-"Nu."#,##0.00;"-"';
const FONT = 'Garamond';
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const thin = { style: 'thin' as const, color: { argb: 'FF7F7F7F' } };
const border: Partial<ExcelJS.Borders> = { top: thin, left: thin, bottom: thin, right: thin };

export function statementSheet(wb: ExcelJS.Workbook, sheetName: string, st: Statement, company: string, scopeLabel: string) {
  const ws = wb.addWorksheet(sheetName.slice(0, 31), {
    views: [{ state: 'frozen', ySplit: 4, showGridLines: false }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  ws.columns = [{ width: 7 }, { width: 22 }, { width: 22 }, { width: 40 }, { width: 15 }, { width: 15 }, { width: 16 }, { width: 17 }];
  const font = (extra: Partial<ExcelJS.Font> = {}): Partial<ExcelJS.Font> => ({ name: FONT, size: 11, ...extra });

  ws.mergeCells(1, 1, 1, 8);
  const t = ws.getCell(1, 1);
  t.value = 'EXPENSE STATEMENT';
  t.font = font({ bold: true, size: 13 });
  t.alignment = { vertical: 'middle' };
  ws.getRow(1).height = 24;
  ws.mergeCells(2, 1, 2, 8);
  ws.getCell(2, 1).value = `${company}${scopeLabel ? ` — ${scopeLabel}` : ''}`;
  ws.getCell(2, 1).font = font({ italic: true, color: { argb: 'FF595959' } });

  // Two-row header: the period band over the four figure columns.
  const h1 = ws.getRow(3);
  const h2 = ws.getRow(4);
  ['Sl. No', 'Unit', 'Sites/Project', 'Description of Work'].forEach((v, i) => {
    ws.mergeCells(3, i + 1, 4, i + 1);
    h1.getCell(i + 1).value = v;
  });
  ws.mergeCells(3, 5, 3, 8);
  h1.getCell(5).value = st.range.label;
  ['Labour Cost', 'Material Cost', 'Amount (LC+MC)', 'Total Amount'].forEach((v, i) => (h2.getCell(5 + i).value = v));
  for (const r of [h1, h2]) {
    r.height = 22;
    for (let c = 1; c <= 8; c++) {
      const cell = r.getCell(c);
      cell.fill = fill(GOLD);
      cell.font = font({ bold: true, color: { argb: 'FFFFFFFF' } });
      cell.alignment = { vertical: 'middle', horizontal: c >= 5 ? 'center' : 'left', wrapText: true };
      cell.border = border;
    }
  }

  let sl = 0;
  for (const it of st.items) {
    if (it.kind === 'heading') {
      const r = ws.addRow([`${'  '.repeat(it.depth)}${it.name}`, '', '', '', it.total.lc, it.total.mc, it.total.total, '']);
      ws.mergeCells(r.number, 1, r.number, 4);
      for (let c = 1; c <= 8; c++) {
        const cell = r.getCell(c);
        cell.fill = fill(HEAD_BG);
        cell.font = font({ bold: true });
        cell.border = border;
        if (c >= 5) cell.numFmt = NU;
      }
      continue;
    }
    sl++;
    const first = ws.rowCount + 1;
    const lines = it.sites.length ? it.sites : [{ site: '', lines: [{ description: '', lc: 0, mc: 0, total: 0 }], total: 0 }];
    for (const s of lines) {
      const siteFirst = ws.rowCount + 1;
      for (const l of s.lines) {
        const r = ws.addRow([sl, it.ownSites ? `${it.name} (own sites)` : it.name, s.site, l.description, l.lc, l.mc, l.total, it.total.total]);
        for (let c = 1; c <= 8; c++) {
          const cell = r.getCell(c);
          cell.border = border;
          cell.font = font();
          cell.alignment = { vertical: 'middle', wrapText: true };
          if (c >= 5) {
            cell.numFmt = NU;
            cell.fill = fill(GREY);
          }
        }
      }
      if (ws.rowCount > siteFirst) ws.mergeCells(siteFirst, 3, ws.rowCount, 3);
    }
    const last = ws.rowCount;
    if (last > first) for (const c of [1, 2, 8]) ws.mergeCells(first, c, last, c);
    ws.getCell(first, 1).alignment = { vertical: 'middle', horizontal: 'left' };
    ws.getCell(first, 8).alignment = { vertical: 'middle', horizontal: 'center' };
  }

  const tr = ws.addRow(['Total Expenses Amount', '', '', '', st.total.lc, st.total.mc, st.total.total, '']);
  ws.mergeCells(tr.number, 1, tr.number, 4);
  for (let c = 1; c <= 8; c++) {
    const cell = tr.getCell(c);
    cell.fill = fill(CREAM);
    cell.font = font({ bold: true });
    cell.border = border;
    if (c >= 5) cell.numFmt = NU;
  }
  if (st.items.length === 0) {
    const r = ws.addRow(['No expenses recorded for this period.']);
    ws.mergeCells(r.number, 1, r.number, 8);
    r.getCell(1).font = font({ italic: true, color: { argb: 'FF7F7F7F' } });
  }
}

export async function statementWorkbook(
  range: StatementRange,
  rootIds: string[] | undefined,
  opts: { keepEmpty?: boolean; nodeId?: string },
  company: string,
  scopeLabel: string
) {
  const wb = new ExcelJS.Workbook();
  wb.creator = company;
  const main = await buildStatement(range, rootIds, opts);
  statementSheet(wb, range.period === 'year' ? `Year ${range.anchor}` : range.period === 'month' ? range.label : range.label.replace(/[\\/*?:[\]]/g, ''), main, company, scopeLabel);

  if (range.period === 'month') {
    // A sheet per week of the month, like the paper statement.
    let d = range.from;
    while (d < range.to) {
      const w = monthWeek(d);
      const sub: StatementRange = { ...range, period: 'week', from: w.start, to: new Date(w.end.getTime() + DAY), label: weekLabel(w) };
      statementSheet(wb, `Week ${w.n}`, await buildStatement(sub, rootIds, opts), company, scopeLabel);
      d = new Date(w.end.getTime() + DAY);
    }
  } else if (range.period === 'year') {
    const y = range.from.getUTCFullYear();
    for (let m = 0; m < 12; m++) {
      const sub: StatementRange = { ...range, period: 'month', from: utc(y, m, 1), to: utc(y, m + 1, 1), label: `${MONTHS_LONG[m]} ${y}` };
      statementSheet(wb, MONTHS[m], await buildStatement(sub, rootIds, opts), company, scopeLabel);
    }
  }
  return wb.xlsx.writeBuffer();
}
