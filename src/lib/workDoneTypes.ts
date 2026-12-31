// Work Done record (VCSC-2): measurement, abstract, BOQ and Rate Analysis.
// The rules only, shared by the server and the pages (safe in the browser).

export const WORK_DONE_SITE = 'vcsc2';

export const r2 = (n: number) => Math.round((n + Number.EPSILON * Math.sign(n)) * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export const UNITS = ['m³', 'm²', 'm', 'kg', 'tonne', 'nos'];
const ALIASES: Record<string, string> = {
  'm³': 'm³', m3: 'm³', cum: 'm³', cubicmetre: 'm³', cubicmeter: 'm³',
  'm²': 'm²', m2: 'm²', sqm: 'm²', squaremetre: 'm²', squaremeter: 'm²',
  m: 'm', rm: 'm', rmt: 'm', lm: 'm', metre: 'm', meter: 'm', mtr: 'm',
  kg: 'kg', kgs: 'kg', tonne: 'tonne', ton: 'tonne', tonnes: 'tonne', mt: 'tonne',
  no: 'nos', nos: 'nos', each: 'nos', pcs: 'nos', number: 'nos',
};
/** "Cu.m", "m3" and "cum" are all m³; a unit we don't know stays as typed. */
export const normalUnit = (u: string) => ALIASES[u.toLowerCase().replace(/[\s.]/g, '')] ?? u.trim();

// ---- Detailed measurement --------------------------------------------------
export type MeasureLine = { description: string; deduct: boolean; nos: number | null; length: number | null; breadth: number | null; height: number | null; factor: number | null };

/** How many of L, B and H each unit takes. Other units take any. */
const DIMS: Record<string, number> = { 'm³': 3, 'm²': 2, m: 1, nos: 0 };
export const measureHint = (unit: string) =>
  unit === 'm³' ? 'Nos × L × B × H, in metres.'
  : unit === 'm²' ? 'Nos × any two of L, B and H, in metres.'
  : unit === 'm' ? 'Nos × length, in metres.'
  : unit === 'nos' ? 'Count only.'
  : unit === 'kg' || unit === 'tonne' ? 'Nos × length × kg per metre. For weighed material, enter only the weight in kg.'
  : 'Nos × whichever sizes apply.';
export const factorLabel = (unit: string) => (unit === 'kg' || unit === 'tonne' ? 'kg / m' : 'Factor');

/** What is wrong with a line, or '' when it can be measured. */
export function lineProblem(l: MeasureLine, unit: string): string {
  if (!l.description.trim()) return 'write what was measured.';
  const all = [l.nos, l.length, l.breadth, l.height, l.factor];
  if (all.some((v) => v != null && (!Number.isFinite(v) || v <= 0))) return 'every figure must be more than 0. Tick Deduct to take off an opening.';
  if (all.every((v) => v == null)) return 'enter the measurement.';
  const dims = [l.length, l.breadth, l.height].filter((v) => v != null).length;
  const need = DIMS[unit];
  if (need != null && dims !== need)
    return need === 3 ? 'm³ needs L, B and H.' : need === 2 ? 'm² needs exactly two of L, B and H.' : need === 1 ? 'metres need one length only.' : 'nos needs only the count.';
  if (unit === 'nos' && l.nos == null) return 'enter the Nos.';
  if ((unit === 'kg' || unit === 'tonne') && l.factor == null) return 'enter the kg per metre, or the weight.';
  return '';
}

/** Blank figures count as 1. Rounded to 0.01 (tonnes to 0.001); a deduction is negative. */
export function lineQty(l: MeasureLine, unit: string): number {
  const v = [l.nos, l.length, l.breadth, l.height, l.factor].reduce<number>((n, x) => n * (x ?? 1), 1);
  const q = unit === 'tonne' ? r3(v / 1000) : r2(v);
  return l.deduct ? -q : q;
}
export const totalQty = (lines: MeasureLine[], unit: string) => r3(lines.reduce((n, l) => n + lineQty(l, unit), 0));

// ---- Rate Analysis ---------------------------------------------------------
export type RaKind = 'LABOUR' | 'MATERIAL' | 'MACHINERY';
export const RA_KINDS: { key: RaKind; label: string }[] = [
  { key: 'LABOUR', label: 'Labour' },
  { key: 'MATERIAL', label: 'Materials' },
  { key: 'MACHINERY', label: 'Machinery' },
];
export type RaLine = { kind: RaKind; description: string; unit: string; quantity: number; rate: number };
export type RaInput = { raFor: number; toolsPct: number; waterPct: number; profitPct: number; raLines: RaLine[] };
export type Direct = { labour: number; material: number; machinery: number; total: number };

export function rateAnalysis(i: RaInput) {
  if (i.raLines.length === 0) return null;
  const sum = (k: RaKind) => r2(i.raLines.filter((l) => l.kind === k).reduce((n, l) => n + r2(l.quantity * l.rate), 0));
  const labour = sum('LABOUR');
  const material = sum('MATERIAL');
  const machinery = sum('MACHINERY');
  const a = r2(labour + material + machinery);
  const tools = r2((a * i.toolsPct) / 100);
  const b = r2(a + tools);
  const water = r2((b * i.waterPct) / 100);
  const c = r2(b + water);
  const profit = r2((c * i.profitPct) / 100);
  const total = r2(c + profit);
  const per = (n: number) => r2(n / i.raFor);
  /** Labour, materials and machinery for ONE unit, before the percentages. */
  const direct: Direct = { labour: per(labour), material: per(material), machinery: per(machinery), total: per(a) };
  return { labour, material, machinery, a, tools, b, water, c, profit, total, rate: per(total), direct };
}

// ---- What the pages get ----------------------------------------------------
export type BoqRow = {
  id: string; projectId: string; heading: string; itemNo: string; description: string; unit: string; quantity: number;
  /** The agreed rate, if one was typed. */
  rate: number | null;
  raFor: number; toolsPct: number; waterPct: number; profitPct: number; active: boolean;
  raLines: RaLine[];
  used: boolean;
};
/** The rate work is valued at: the agreed BOQ rate, else the Rate Analysis. */
export const boqRate = (i: Pick<BoqRow, 'rate'> & RaInput): number | null => i.rate ?? rateAnalysis(i)?.rate ?? null;

/** One entry's share of the day's real cost. null total = can't be told; the notes say why. */
export type Actual = Direct & { perUnit: number; workers: number; shared: boolean };
export type EntryRow = {
  id: string; groupId: string; boqItemId: string; date: string; site: string; unitName: string; workKey: string; workText: string;
  machineryCost: number | null; remarks: string | null; createdBy: string; checkedBy: string | null; canCheck: boolean; locked: boolean;
  lines: MeasureLine[]; quantity: number;
  actual: Actual | null; notes: string[];
};

/** The day's real cost of one work: its workers' pay and the materials used on it. */
export type WorkCost = { labour: number; material: number; workers: number; notes: string[] };

/**
 * Splits one work's cost over the BOQ items measured under it. One item takes
 * all of it. Several (e.g. concrete and its steel) share it by their standard
 * value, since the roster doesn't say who did which.
 */
export function shareCost(cost: WorkCost | undefined, rows: { id: string; quantity: number; machineryCost: number | null; standard: number | null }[]) {
  const out = new Map<string, { actual: Actual | null; notes: string[] }>();
  const weights = rows.map((r) => (r.standard ? r.quantity * r.standard : 0));
  const all = weights.reduce((n, w) => n + w, 0);
  const split = rows.length === 1 || weights.every((w) => w > 0);
  rows.forEach((r, k) => {
    if (!cost) return out.set(r.id, { actual: null, notes: ['The work item was removed from the Work Plan, so its cost is not known.'] });
    const notes = [...cost.notes];
    if (!split) return out.set(r.id, { actual: null, notes: [...notes, 'Several BOQ items were measured for this work. Give each a rate so the cost can be shared.'] });
    const part = rows.length === 1 ? 1 : weights[k] / all;
    const labour = r2(cost.labour * part);
    const material = r2(cost.material * part);
    const machinery = r2(r.machineryCost ?? 0);
    const total = r2(labour + material + machinery);
    if (rows.length > 1) notes.push('Cost shared between the BOQ items of this work by their standard value.');
    if (total === 0) return out.set(r.id, { actual: null, notes: [...notes, 'No workers or materials are on this work item yet.'] });
    out.set(r.id, { actual: { labour, material, machinery, total, perUnit: r2(total / r.quantity), workers: cost.workers, shared: rows.length > 1 }, notes });
  });
  return out;
}

/** What a day's cost is compared with: the standard labour, materials and machinery, before the percentages are added. */
export const standardDirect = (i: RaInput) => rateAnalysis(i)?.direct ?? null;

// ---- Abstract --------------------------------------------------------------
/** Previous, this period and up to date for one BOQ item. from and to are inclusive. */
export function progressOf(item: BoqRow, entries: EntryRow[], from: string, to: string) {
  const mine = entries.filter((e) => e.boqItemId === item.id && (!to || e.date <= to));
  const sum = (l: EntryRow[]) => r3(l.reduce((n, e) => n + e.quantity, 0));
  const previous = from ? sum(mine.filter((e) => e.date < from)) : 0;
  const now = sum(mine.filter((e) => !from || e.date >= from));
  const upTo = r3(previous + now);
  const rate = boqRate(item);
  const value = (q: number) => (rate == null ? null : r2(q * rate));
  return {
    previous, now, upTo, balance: r3(item.quantity - upTo), over: upTo > item.quantity + 1e-9, unchecked: sum(mine.filter((e) => !e.checkedBy)), rate,
    boqAmount: value(item.quantity), nowAmount: value(now), upToAmount: value(upTo),
  };
}

/** Average real cost per unit over the entries whose cost is known. */
export function averageActual(entries: EntryRow[]) {
  const known = entries.filter((e) => e.actual);
  const q = known.reduce((n, e) => n + e.quantity, 0);
  if (!q) return null;
  const per = (k: keyof Direct) => r2(known.reduce((n, e) => n + e.actual![k], 0) / q);
  return { labour: per('labour'), material: per('material'), machinery: per('machinery'), total: per('total'), quantity: r3(q), days: new Set(known.map((e) => e.date)).size };
}
export const percentOver = (actual: number, standard: number) => (standard ? Math.round((actual / standard - 1) * 1000) / 10 : null);
