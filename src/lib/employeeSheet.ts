/**
 * Compares the HR "Employees" Google Sheet with the people in this system.
 * Pure — the sheet is fetched and changes are saved in /api/employee-sync.
 * The sheet is only ever read; nothing is written back to it.
 */
import { EMPLOYMENT_TYPES, GENDERS, MARITAL_STATUSES } from '@/lib/personProfileFields';

export const SHEET_SITE = 'vcsc2'; // the people in the sheet are this site's

export type SheetEmployee = {
  id: string;
  name: string;
  designation: string;
  type: string;
  status: string;
  cid: string;
  tpn: string;
  bloodGroup: string;
  mobile: string;
  // Personal details; blank when the sheet (or an older Apps Script) doesn't send them.
  maritalStatus: string;
  joiningDate: string;
  gender: string;
  dateOfBirth: string;
  educationLevel: string;
  personalEmail: string;
  village: string;
  gewog: string;
  dzongkhag: string;
  houseNumber: string;
  thramNumber: string;
  emergencyName: string;
  emergencyRelation: string;
  emergencyPhone: string;
  photoFileId: string; // Google Drive file ID of the half photo
};
export type SyncField =
  | 'bloodGroup'
  | 'cidNumber'
  | 'tpn'
  | 'phone'
  | 'employmentType'
  | 'maritalStatus'
  | 'joiningDate'
  | 'gender'
  | 'dateOfBirth'
  | 'educationLevel'
  | 'personalEmail'
  | 'village'
  | 'gewog'
  | 'dzongkhag'
  | 'houseNumber'
  | 'thramNumber'
  | 'emergencyName'
  | 'emergencyRelation'
  | 'emergencyContact'
  | 'photo';
export type SyncKind = 'USER' | 'WORKER' | 'DRIVER';
/** Dates as 'YYYY-MM-DD'. */
export type SystemPerson = {
  kind: SyncKind;
  id: string;
  name: string;
  eid: string | null;
  detail: string;
  active: boolean;
} & { [F in SyncField]?: string | null };

export const DATE_FIELDS: SyncField[] = ['joiningDate', 'dateOfBirth'];
export const FIELD_LABEL: Record<SyncField, string> = {
  bloodGroup: 'Blood group',
  cidNumber: 'CID / WP No.',
  tpn: 'TPN',
  phone: 'Mobile',
  employmentType: 'Employment type',
  maritalStatus: 'Marital status',
  joiningDate: 'Date of joining',
  gender: 'Gender',
  dateOfBirth: 'Date of birth',
  educationLevel: 'Education',
  personalEmail: 'Personal email',
  village: 'Village',
  gewog: 'Gewog',
  dzongkhag: 'Dzongkhag',
  houseNumber: 'House no.',
  thramNumber: 'Thram no.',
  emergencyName: 'Emergency contact',
  emergencyRelation: 'Relation',
  emergencyContact: 'Emergency phone',
  photo: 'Half photo',
};
/**
 * The half photo isn't a text field: `photo` on a SystemPerson is its
 * state — null (no photo), 'app' (added here) or 'sheet:<file id>'. A photo
 * change's `to` is the sheet's file ID.
 */
export const photoState = (p: { sourceId: string | null } | undefined) => (!p ? null : p.sourceId ? `sheet:${p.sourceId}` : 'app');
export const isDriveId = (s: string) => /^[\w-]{20,100}$/.test(s);
/** `from` null = blank in the system. `warning` = look twice before accepting. */
export type SyncChange = { field: SyncField; from: string | null; to: string; warning?: string };
export type SyncMatch = {
  by: 'cid' | 'name' | 'similar';
  sheet: { id: string; name: string; designation: string; type: string };
  person: { kind: SyncKind; id: string; name: string; eid: string | null; detail: string };
  changes: SyncChange[];
};
type Brief = { id: string; name: string; detail: string; note?: string };
export type SyncReport = {
  total: number;
  matched: number;
  matches: SyncMatch[];
  onlyInSheet: Brief[];
  onlyInSystem: Brief[];
  maybeLeft: Brief[];
  inactiveHere: Brief[];
  sheetProblems: Brief[];
};

const PERSONAL: SyncField[] = [
  'maritalStatus',
  'joiningDate',
  'gender',
  'dateOfBirth',
  'educationLevel',
  'personalEmail',
  'village',
  'gewog',
  'dzongkhag',
  'houseNumber',
  'thramNumber',
  'emergencyName',
  'emergencyRelation',
  'emergencyContact',
];
/** Workers' category is their manpower category, so the sheet's employment type isn't taken for them. */
export const FIELDS_FOR: Record<SyncKind, SyncField[]> = {
  USER: ['bloodGroup', 'cidNumber', 'tpn', 'phone', 'employmentType', ...PERSONAL],
  WORKER: ['bloodGroup', 'cidNumber', 'tpn', 'phone', ...PERSONAL],
  DRIVER: ['bloodGroup', 'cidNumber', 'tpn', 'phone', 'employmentType', ...PERSONAL],
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const realDate = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return y > 1900 && y < 2100 && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
    ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    : '';
};
/**
 * A sheet date as 'YYYY-MM-DD'. Takes 2024-05-12, 12/05/2024 (day first, as
 * written in Bhutan), 12-May-2024 and May 12, 2024. '' if it isn't a date.
 */
export function sheetDate(raw: string): string {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return realDate(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) {
    const a = +m[1], b = +m[2];
    // Day first, unless the first number can only be a month.
    return b > 12 && a <= 12 ? realDate(+m[3], a, b) : realDate(+m[3], b, a);
  }
  m = /^(\d{1,2})[\s/-]+([A-Za-z]{3,})[\s/,-]+(\d{4})$/.exec(s);
  if (m && MONTHS.includes(m[2].slice(0, 3).toLowerCase())) return realDate(+m[3], MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]);
  m = /^([A-Za-z]{3,})\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (m && MONTHS.includes(m[1].slice(0, 3).toLowerCase())) return realDate(+m[3], MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]);
  return '';
}
/** A value matched to one of the app's own choices (any case); else the value as written. */
const choice = (s: string, options: string[], aliases: Record<string, string> = {}) =>
  options.find((o) => o.toLowerCase() === s.toLowerCase()) ?? aliases[s.toLowerCase()] ?? s;

export const tidy = (v: unknown) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return /^(-+|—|n\/?a|nil|none|null)$/i.test(s) ? '' : s;
};
/** For comparing: ignores case, spaces and punctuation. */
const key = (v: unknown) => tidy(v).toLowerCase().replace(/[^\p{L}\p{N}+-]/gu, '');
const nameKey = (v: string) => tidy(v).toLowerCase().replace(/[^\p{L}]/gu, '');

/** The value as it would be saved, or '' when the sheet has nothing usable. */
export function cleanValue(field: SyncField, raw: unknown): string {
  const s = tidy(raw);
  if (field === 'bloodGroup') {
    const b = s.toUpperCase().replace(/\s/g, '');
    return /^(A|B|AB|O)[+-]$/.test(b) ? b : '';
  }
  if (field === 'tpn') return s.toUpperCase().replace(/\s/g, '').slice(0, 40);
  if (field === 'phone' || field === 'emergencyContact') return s.replace(/\D/g, '').length >= 6 ? s.slice(0, 40) : '';
  if (field === 'cidNumber') return s.slice(0, 40);
  if (DATE_FIELDS.includes(field)) return sheetDate(s);
  if (field === 'personalEmail') return /^\S+@\S+\.\S+$/.test(s) ? s.slice(0, 200) : '';
  if (field === 'gender') return choice(s, GENDERS, { m: 'Male', f: 'Female' });
  if (field === 'maritalStatus') return choice(s, MARITAL_STATUSES, { unmarried: 'Single' });
  if (field === 'employmentType') return choice(s, EMPLOYMENT_TYPES);
  return s.slice(0, 200);
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

/** Items sharing a key; items without one are left out. */
function groupBy<T>(items: T[], by: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = by(it);
    if (k) m.set(k, [...(m.get(k) ?? []), it]);
  }
  return m;
}

const isActive = (e: SheetEmployee) => !/inactive|left|resigned|terminated/i.test(e.status);

export function compareSheet(sheet: SheetEmployee[], people: SystemPerson[]): SyncReport {
  const rows = sheet.filter((e) => nameKey(e.name));
  const brief = (e: SheetEmployee, note?: string): Brief => ({
    id: e.id,
    name: tidy(e.name),
    detail: [tidy(e.designation), tidy(e.type)].filter(Boolean).join(' · '),
    note,
  });
  const briefPerson = (p: SystemPerson): Brief => ({ id: p.eid || '—', name: p.name, detail: p.detail });

  const pairs: { e: SheetEmployee; p: SystemPerson; by: SyncMatch['by'] }[] = [];
  const doneRows = new Set<SheetEmployee>();
  const donePeople = new Set<SystemPerson>();
  const pair = (e: SheetEmployee, p: SystemPerson, by: SyncMatch['by']) => {
    pairs.push({ e, p, by });
    doneRows.add(e);
    donePeople.add(p);
  };

  // Two rows with one CID can't both be right, so neither is used until the sheet is fixed.
  const sheetProblems: Brief[] = [];
  const problemCids = new Set<string>();
  const rowsByCid = groupBy(rows, (e) => key(e.cid));
  for (const [cid, same] of rowsByCid) {
    if (same.length < 2) continue;
    problemCids.add(cid);
    for (const e of same) {
      const others = same.filter((x) => x !== e).map((x) => `${tidy(x.name)} (${x.id})`);
      sheetProblems.push(brief(e, `Same CID / work permit number as ${others.join(', ')}`));
      doneRows.add(e);
    }
  }

  // 1. The same CID / work permit number, held by one person on each side.
  const peopleByCid = groupBy(people, (p) => key(p.cidNumber));
  for (const [cid, [e, ...more]] of rowsByCid) {
    const found = peopleByCid.get(cid) ?? [];
    if (more.length === 0 && found.length === 1) pair(e, found[0], 'cid');
  }

  // 2. The same name, then 3. a nearly identical one — only with exactly one candidate each way.
  const leftRows = () => rows.filter((e) => !doneRows.has(e));
  const leftPeople = () => people.filter((p) => !donePeople.has(p));
  const peopleByName = groupBy(leftPeople(), (p) => nameKey(p.name));
  for (const [name, [e, ...more]] of groupBy(leftRows(), (x) => nameKey(x.name))) {
    const found = peopleByName.get(name) ?? [];
    if (more.length === 0 && found.length === 1) pair(e, found[0], 'name');
  }
  const close = (a: string, b: string) =>
    Math.min(a.length, b.length) >= 8 && Math.abs(a.length - b.length) <= 2 && a !== b && editDistance(a, b) <= 2;
  const restRows = leftRows();
  const restPeople = leftPeople();
  for (const e of restRows) {
    const found = restPeople.filter((p) => close(nameKey(e.name), nameKey(p.name)));
    if (found.length !== 1) continue;
    const back = restRows.filter((x) => close(nameKey(x.name), nameKey(found[0].name)));
    if (back.length === 1) pair(e, found[0], 'similar');
  }

  const rowsByTpn = groupBy(rows, (e) => cleanValue('tpn', e.tpn));
  const matches: SyncMatch[] = [];
  for (const { e, p, by } of pairs) {
    if (!p.active) continue;
    const inSheet: Record<SyncField, string> = {
      bloodGroup: e.bloodGroup,
      cidNumber: e.cid,
      tpn: e.tpn,
      phone: e.mobile,
      employmentType: e.type,
      maritalStatus: e.maritalStatus,
      joiningDate: e.joiningDate,
      gender: e.gender,
      dateOfBirth: e.dateOfBirth,
      educationLevel: e.educationLevel,
      personalEmail: e.personalEmail,
      village: e.village,
      gewog: e.gewog,
      dzongkhag: e.dzongkhag,
      houseNumber: e.houseNumber,
      thramNumber: e.thramNumber,
      emergencyName: e.emergencyName,
      emergencyRelation: e.emergencyRelation,
      emergencyContact: e.emergencyPhone,
      photo: e.photoFileId,
    };
    const changes: SyncChange[] = [];
    for (const field of FIELDS_FOR[p.kind]) {
      const to = cleanValue(field, inSheet[field]);
      const from = tidy(p[field]) || null;
      if (!to || key(to) === key(from)) continue;
      let warning: string | undefined;
      if (field === 'cidNumber' && /^\d+$/.test(to) && to.length < 11) warning = `only ${to.length} digits`;
      if (field === 'cidNumber' && from && by !== 'cid') warning = 'the CIDs differ, so this may be another person';
      if (field === 'tpn' && (rowsByTpn.get(to)?.length ?? 0) > 1) warning = 'used for more than one person in the sheet';
      if (field === 'joiningDate' && from) warning = 'changes leave balances';
      // 03/04/2020 could be 3 April or 4 March; day-first was assumed.
      if (DATE_FIELDS.includes(field) && /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}$/.test(tidy(inSheet[field]))) {
        const [a, b] = tidy(inSheet[field]).split(/[/.-]/).map(Number);
        if (a <= 12 && b <= 12 && a !== b) warning = 'check the day and month aren’t swapped';
      }
      changes.push({ field, from, to, ...(warning ? { warning } : {}) });
    }
    const photoId = tidy(e.photoFileId);
    if (isDriveId(photoId) && p.photo !== `sheet:${photoId}`) {
      const from = p.photo ?? null;
      changes.push({ field: 'photo', from, to: photoId, ...(from === 'app' ? { warning: 'replaces the photo added here' } : {}) });
    }
    if (changes.length === 0) continue;
    matches.push({
      by,
      sheet: { id: e.id, name: tidy(e.name), designation: tidy(e.designation), type: tidy(e.type) },
      person: { kind: p.kind, id: p.id, name: p.name, eid: p.eid, detail: p.detail },
      changes,
    });
  }

  const namesakes = groupBy(people, (p) => nameKey(p.name));
  return {
    total: rows.length,
    matched: pairs.length,
    matches,
    onlyInSheet: leftRows()
      .filter(isActive)
      .map((e) => brief(e, namesakes.has(nameKey(e.name)) ? 'This name is in the system, but it can’t be matched for certain' : undefined)),
    onlyInSystem: leftPeople()
      .filter((p) => p.active && !problemCids.has(key(p.cidNumber)))
      .map(briefPerson),
    maybeLeft: pairs.filter(({ e, p }) => p.active && !isActive(e)).map(({ p }) => briefPerson(p)),
    inactiveHere: pairs.filter(({ e, p }) => !p.active && isActive(e)).map(({ p }) => briefPerson(p)),
    sheetProblems,
  };
}
