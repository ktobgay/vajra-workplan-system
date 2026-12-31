import { NextResponse } from 'next/server';
import { day, sheetsToExcel, sheetsToPdf, slug, type Cell, type Col, type Row, type Sheet } from '@/lib/companySheet';
import { projectRecord, workDoneSession } from '@/lib/workDone';
import { averageActual, boqRate, factorLabel, lineQty, percentOver, progressOf, r2, RA_KINDS, rateAnalysis, type BoqRow } from '@/lib/workDoneTypes';

const isDay = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '');
type Data = NonNullable<Awaited<ReturnType<typeof projectRecord>>>;

/**
 * ?projectId=&what=measurement|abstract|boq|ra|compare|all &from= &to= &item= (one BOQ item) &format=xlsx|pdf
 */
export async function GET(req: Request) {
  const s = await workDoneSession();
  if (s.error) return s.error;
  const q = new URL(req.url).searchParams;
  const found = await projectRecord(q.get('projectId') ?? '', s.user, s.manage);
  if (!found) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  const only = q.get('item');
  const d = only ? { ...found, items: found.items.filter((i) => i.id === only), entries: found.entries.filter((e) => e.boqItemId === only) } : found;
  const from = isDay(q.get('from'));
  const to = isDay(q.get('to'));
  const make = { measurement: () => measurement(d, from, to), abstract: () => abstract(d, from, to), boq: () => boq(d), ra: () => ra(d), compare: () => compare(d, from, to) };
  const what = q.get('what') ?? 'all';
  const sheets = what === 'all' ? Object.values(make).map((f) => f()) : what in make ? [make[what as keyof typeof make]()] : [];
  if (sheets.length === 0) return NextResponse.json({ error: 'Nothing found to download.' }, { status: 404 });
  const pdf = q.get('format') === 'pdf';
  const body = pdf ? await sheetsToPdf(sheets) : await sheetsToExcel(sheets);
  return new NextResponse(body as any, {
    headers: {
      'Content-Type': pdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="VIPL_VCSC-2_${sheets.length > 1 ? 'Work-Done' : sheets[0].file}_${slug(d.project.name)}.${pdf ? 'pdf' : 'xlsx'}"`,
    },
  });
}

const period = (from: string, to: string): [string, string] => ['Period', from && from === to ? day(from) : from || to ? `${from ? day(from) : 'Start'} to ${to ? day(to) : 'today'}` : 'Start to today'];
const NO: Col = { h: 'Item no.', w: 9 };
const DESC: Col = { h: 'Description', w: 42 };
const UNIT: Col = { h: 'Unit', w: 8 };
const qty = (h: string): Col => ({ h, w: 11, num: true });
const nu = (h: string, total = false): Col => ({ h, w: 14, money: true, total });

/** Rows in BOQ order, with a row above each part of the BOQ. */
function byHeading(items: BoqRow[], n: number, row: (i: BoqRow) => Row[]): Row[] {
  const out: Row[] = [];
  for (const h of [...new Set(items.map((i) => i.heading))]) {
    const inside = items.filter((i) => i.heading === h).flatMap(row);
    if (inside.length && h) out.push({ style: 'heading', cells: ['', h, ...Array<Cell>(n - 2).fill(null)] });
    out.push(...inside);
  }
  return out;
}

function measurement(d: Data, from: string, to: string): Sheet {
  const cols: Col[] = [{ h: 'Date', w: 11 }, { h: 'Site / Unit', w: 26 }, { h: 'Description', w: 34 }, qty('Nos'), qty('L'), qty('B'), qty('H'), { h: 'Factor or kg/m', w: 10, num: true }, qty('Quantity'), UNIT];
  const rows: Row[] = [];
  for (const i of d.items) {
    const mine = d.entries.filter((e) => e.boqItemId === i.id && (!from || e.date >= from) && (!to || e.date <= to));
    if (!mine.length) continue;
    rows.push({ style: 'heading', cells: [i.itemNo, null, i.description, ...Array<Cell>(7).fill(null)] });
    for (const e of mine) {
      e.lines.forEach((l, k) => rows.push([k ? '' : day(e.date), k ? '' : [e.site, e.unitName].filter(Boolean).join(' / '), l.deduct ? `Deduct ${l.description}` : l.description, l.nos, l.length, l.breadth, l.height, l.factor, lineQty(l, i.unit), i.unit]));
      if (!e.checkedBy) rows.push(['', '', '(not checked yet)', null, null, null, null, null, null, null]);
    }
    rows.push({ style: 'bold', cells: ['', '', `Total carried to abstract`, null, null, null, null, null, Math.round(mine.reduce((n, e) => n + e.quantity, 0) * 1000) / 1000, i.unit] });
  }
  return { title: 'DETAILED MEASUREMENT', tab: 'Measurement', file: 'Detailed-Measurement', facts: [['Project', d.project.name], period(from, to)], cols, rows, sign: ['Measured by', 'Checked by'] };
}

function abstract(d: Data, from: string, to: string): Sheet {
  const cols = [NO, { ...DESC, w: 34 }, UNIT, qty('BOQ qty'), qty('Previous'), qty('This period'), qty('Up to date'), qty('Balance'), nu('Rate (Nu.)'), nu('This period (Nu.)', true), nu('Up to date (Nu.)', true)];
  const all = d.items.map((i) => ({ i, p: progressOf(i, d.entries, from, to) }));
  const open = all.some(({ p }) => p.unchecked > 0);
  const noRate = all.some(({ p }) => p.upTo > 0 && p.rate == null);
  return {
    title: 'ABSTRACT OF WORK DONE', tab: 'Abstract', file: 'Abstract', facts: [['Project', d.project.name], period(from, to)], cols,
    rows: byHeading(d.items, cols.length, (i) => {
      const p = all.find((x) => x.i.id === i.id)!.p;
      return p.upTo > 0 || i.active ? [[i.itemNo, i.description, i.unit, i.quantity, p.previous, p.now, p.upTo, p.balance, p.rate, p.nowAmount, p.upToAmount]] : [];
    }),
    notes: [...(open ? ['Includes measurements that are not checked yet.'] : []), ...(noRate ? ['Items with no rate are not in the totals.'] : [])],
    sign: ['Prepared by', 'Checked by', 'Approved by'],
  };
}

function boq(d: Data): Sheet {
  const cols = [NO, { ...DESC, w: 60 }, UNIT, qty('Quantity'), nu('Rate (Nu.)'), nu('Amount (Nu.)', true)];
  const items = d.items.filter((i) => i.active);
  return {
    title: 'BILL OF QUANTITIES', tab: 'BOQ', file: 'BOQ', facts: [['Project', d.project.name]], cols,
    rows: byHeading(items, cols.length, (i) => {
      const rate = boqRate(i);
      return [[i.itemNo, i.description, i.unit, i.quantity, rate, rate == null ? null : r2(rate * i.quantity)]];
    }),
    notes: items.some((i) => boqRate(i) == null) ? ['Items with no rate are not in the total.'] : [],
  };
}

function ra(d: Data): Sheet {
  const rows: Row[] = [];
  for (const i of d.items) {
    const a = rateAnalysis(i);
    if (!a) continue;
    rows.push({ style: 'heading', cells: [i.itemNo, `${i.description} (for ${i.raFor} ${i.unit})`, null, null, null, null] });
    for (const k of RA_KINDS) for (const l of i.raLines.filter((x) => x.kind === k.key)) rows.push([k.label, l.description, l.unit, l.quantity, l.rate, r2(l.quantity * l.rate)]);
    const sub = (label: string, v: number, bold = false): Row => (bold ? { style: 'bold', cells: ['', label, null, null, null, v] } : ['', label, null, null, null, v]);
    rows.push(sub('Total (A)', a.a, true), sub(`Tools, maintenance and wastage ${i.toolsPct}% on A`, a.tools), sub('Total (B)', a.b, true), sub(`Water charges ${i.waterPct}% on B`, a.water), sub('Total (C)', a.c, true), sub(`Profit and overhead ${i.profitPct}% on C`, a.profit), sub(`Total for ${i.raFor} ${i.unit}`, a.total, true), sub(`Rate per ${i.unit}`, a.rate, true));
  }
  return { title: 'RATE ANALYSIS', tab: 'Rate Analysis', file: 'Rate-Analysis', facts: [['Project', d.project.name]], cols: [{ h: 'Item / Kind', w: 12 }, { ...DESC, w: 56 }, UNIT, qty('Quantity'), nu('Rate (Nu.)'), nu('Amount (Nu.)')], rows };
}

function compare(d: Data, from: string, to: string): Sheet {
  const cols = [NO, { ...DESC, w: 34 }, UNIT, qty('Qty done'), nu('Standard labour'), nu('Actual labour'), nu('Standard materials'), nu('Actual materials'), nu('Standard machinery'), nu('Actual machinery'), nu('Standard total'), nu('Actual total'), { h: 'Difference %', w: 10, num: true }];
  return {
    title: 'STANDARD AND ACTUAL COST PER UNIT (NU.)', tab: 'Standard and actual', file: 'Standard-and-Actual', facts: [['Project', d.project.name], period(from, to)], cols,
    rows: byHeading(d.items, cols.length, (i) => {
      const a = averageActual(d.entries.filter((e) => e.boqItemId === i.id && (!from || e.date >= from) && (!to || e.date <= to)));
      const st = rateAnalysis(i)?.direct;
      return a ? [[i.itemNo, i.description, i.unit, a.quantity, st?.labour ?? null, a.labour, st?.material ?? null, a.material, st?.machinery ?? null, a.machinery, st?.total ?? null, a.total, st ? percentOver(a.total, st.total) : null]] : [];
    }),
    notes: ['Labour, materials and machinery only, before the tools, water, profit and overhead percentages.'],
  };
}
