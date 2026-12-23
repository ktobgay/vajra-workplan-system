import ExcelJS from 'exceljs';
import {
  STATUS_CODE,
  STATUS_LABEL,
  attendanceRoster,
  attendanceRows,
  subjectKey,
  type DailyStatus,
  type RosterSection,
} from '@/lib/dailyAttendance';

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------
const DAY_MS = 24 * 60 * 60 * 1000;
const TZ = 'Asia/Thimphu';

export type ExportPerson = {
  name: string;
  eid: string | null;
  detail: string;
  longLeave: boolean;
  /** One entry per day of the period (a single day for the daily export). */
  days: { status: DailyStatus | null; by: string | null; at: Date | null }[];
};
export type ExportSection = { title: string; detailLabel: string; people: ExportPerson[] };
export type AttendanceExport = {
  type: 'daily' | 'monthly';
  title: string; // "Friday, 5 December 2026" / "December 2026"
  fileLabel: string; // 2026-12-05 / 2026-12
  dates: Date[]; // UTC midnights covered
  sections: ExportSection[];
  /** Statuses shown as legend / total columns (default P, LP, L, T). */
  codes?: DailyStatus[];
  /** Sub-heading; default "Daily Attendance" / "Monthly Attendance". */
  heading?: string;
};

export const DEFAULT_CODES: DailyStatus[] = ['PRESENT', 'LATE_PRESENT', 'HALF_DAY', 'LEAVE', 'ON_TOUR', 'ABSENT'];
const longName = (s: DailyStatus) => (s === 'LATE_PRESENT' ? 'Late Present' : STATUS_LABEL[s]);
const shortName = (s: DailyStatus) => (s === 'PRESENT' || s === 'LATE_PRESENT' ? STATUS_CODE[s] : STATUS_LABEL[s]);
const headingOf = (x: { type: string; heading?: string }) => x.heading ?? `${x.type === 'monthly' ? 'Monthly' : 'Daily'} Attendance`;

export async function buildAttendanceExport(type: 'daily' | 'monthly', start: Date): Promise<AttendanceExport> {
  const dates: Date[] = [];
  if (type === 'daily') dates.push(start);
  else {
    const y = start.getUTCFullYear();
    const m = start.getUTCMonth();
    for (let d = new Date(Date.UTC(y, m, 1)); d.getUTCMonth() === m; d = new Date(d.getTime() + DAY_MS)) dates.push(d);
  }
  const end = new Date(dates[dates.length - 1].getTime() + DAY_MS);
  const [roster, rows] = await Promise.all([attendanceRoster(dates[0]), attendanceRows(dates[0], end)]);

  const sections: ExportSection[] = roster
    .filter((s: RosterSection) => s.people.length > 0)
    .map((s) => ({
      title: s.title,
      detailLabel: s.kind === 'DRIVER' ? 'Vehicle' : 'Designation',
      people: s.people.map((p) => {
        const byDay = rows.get(subjectKey(p.kind, p.id));
        return {
          name: p.name,
          eid: p.eid,
          detail: p.detail,
          longLeave: p.longLeave,
          days: dates.map((d) => {
            const r = byDay?.get(d.toISOString().slice(0, 10));
            return { status: (r?.status as DailyStatus) ?? null, by: r?.markedBy.name ?? null, at: r?.updatedAt ?? null };
          }),
        };
      }),
    }));

  const iso = start.toISOString();
  return {
    type,
    title:
      type === 'daily'
        ? start.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
        : start.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    fileLabel: type === 'daily' ? iso.slice(0, 10) : iso.slice(0, 7),
    dates,
    sections,
  };
}

// ---------------------------------------------------------------------------
// Shared look
// ---------------------------------------------------------------------------
const STATUS_ORDER: (DailyStatus | null)[] = ['PRESENT', 'LATE_PRESENT', 'HALF_DAY', 'LEAVE', 'ON_TOUR', 'ABSENT', null];
const COLORS: Record<string, { fg: string; bg: string }> = {
  PRESENT: { fg: '1B5E20', bg: 'D7EDD8' },
  LATE_PRESENT: { fg: '0D47A1', bg: 'D8E7FA' },
  HALF_DAY: { fg: '00695C', bg: 'D2EFEA' },
  LEAVE: { fg: '8A4B00', bg: 'FCE6C4' },
  ON_TOUR: { fg: '5B1A87', bg: 'EADCF5' },
  ABSENT: { fg: '8E1B1B', bg: 'F8D7D7' },
  BLANK: { fg: '8A918C', bg: 'F3F4F1' },
};
const GREEN = '2E7D32';
const FOREST = '1E4F22';
const SAND = 'EFE8DC';
const GOLD = 'C79341';

const label = (s: DailyStatus | null) => (s ? STATUS_LABEL[s] : '—');
const code = (s: DailyStatus | null) => (s ? STATUS_CODE[s] : '');
const colorOf = (s: DailyStatus | null) => COLORS[s ?? 'BLANK'];
const fmtTime = (d: Date | null) =>
  d ? d.toLocaleString('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) : '';

/** Days worked: Present + LP, plus ½ for each Half Day. */
const daysWorked = (pc: Record<string, number>) => pc.PRESENT + pc.LATE_PRESENT + pc.HALF_DAY / 2;

function counts(people: ExportPerson[], dayIdx?: number) {
  const c: Record<string, number> = { PRESENT: 0, LATE_PRESENT: 0, HALF_DAY: 0, LEAVE: 0, ON_TOUR: 0, ABSENT: 0, BLANK: 0 };
  for (const p of people) {
    const days = dayIdx === undefined ? p.days : [p.days[dayIdx]];
    for (const d of days) c[d.status ?? 'BLANK']++;
  }
  return c;
}
const isSunday = (d: Date) => d.getUTCDay() === 0;

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + argb } });
const thin: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFD5D9D2' } },
  left: { style: 'thin', color: { argb: 'FFD5D9D2' } },
  bottom: { style: 'thin', color: { argb: 'FFD5D9D2' } },
  right: { style: 'thin', color: { argb: 'FFD5D9D2' } },
};

export async function attendanceXlsx(x: AttendanceExport, companyName: string): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = companyName;
  const monthly = x.type === 'monthly';
  const ws = wb.addWorksheet(monthly ? 'Monthly Attendance' : 'Daily Attendance', {
    pageSetup: { orientation: monthly ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
    views: [{ showGridLines: false }],
  });

  const nDays = x.dates.length;
  const codes = x.codes ?? DEFAULT_CODES;
  const totalsCols = monthly ? [...codes.map((s) => STATUS_CODE[s]), 'Days'] : [];
  const FIXED = 4; // Sl, EID, Name, Designation/Vehicle
  const colCount = monthly ? FIXED + nDays + totalsCols.length : 7;

  if (monthly) {
    ws.columns = [
      { width: 5 },
      { width: 13 },
      { width: 26 },
      { width: 22 },
      ...x.dates.map(() => ({ width: 4.2 })),
      ...totalsCols.map(() => ({ width: 6 })),
    ];
  } else {
    ws.columns = [{ width: 6 }, { width: 14 }, { width: 30 }, { width: 28 }, { width: 14 }, { width: 22 }, { width: 20 }];
  }

  // Title block
  const title = ws.addRow([companyName]);
  ws.mergeCells(title.number, 1, title.number, colCount);
  title.height = 26;
  title.getCell(1).font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } };
  title.getCell(1).fill = fill(FOREST);
  title.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
  const sub = ws.addRow([`${headingOf(x)} — ${x.title}`]);
  ws.mergeCells(sub.number, 1, sub.number, colCount);
  sub.height = 20;
  sub.getCell(1).font = { bold: true, size: 12, color: { argb: 'FF' + FOREST } };
  sub.getCell(1).fill = fill(SAND);
  sub.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };

  // Legend
  const legend = ws.addRow([]);
  let c = 1;
  legend.getCell(c++).value = 'Legend:';
  legend.getCell(1).font = { bold: true, size: 9 };
  for (const s of codes) {
    const cell = legend.getCell(monthly ? c + 1 : c);
    cell.value = monthly ? `${STATUS_CODE[s]} = ${longName(s)}` : s === 'LATE_PRESENT' ? 'LP (Late Present)' : longName(s);
    cell.font = { bold: true, size: 9, color: { argb: 'FF' + COLORS[s].fg } };
    cell.fill = fill(COLORS[s].bg);
    cell.alignment = { horizontal: 'center' };
    if (monthly) {
      ws.mergeCells(legend.number, c + 1, legend.number, c + 4);
      c += 5;
    } else c++;
  }

  // Overall summary
  const all = x.sections.flatMap((s) => s.people);
  const tot = counts(all);
  const summary = ws.addRow([]);
  const parts = (c: Record<string, number>) => codes.map((s) => `${c[s]} ${shortName(s)}`).join(' · ');
  summary.getCell(1).value = monthly
    ? `${all.length} people · ${parts(tot)} (person-days)`
    : `${all.length} people · ${parts(tot)} · ${tot.BLANK} not marked`;
  ws.mergeCells(summary.number, 1, summary.number, colCount);
  summary.getCell(1).font = { italic: true, size: 10, color: { argb: 'FF555E57' } };
  ws.addRow([]);

  for (const sec of x.sections) {
    const sc = counts(sec.people);
    const band = ws.addRow([`${sec.title}  (${sec.people.length})`]);
    ws.mergeCells(band.number, 1, band.number, colCount);
    band.height = 20;
    band.getCell(1).font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
    band.getCell(1).fill = fill(GREEN);
    band.getCell(1).alignment = { vertical: 'middle', indent: 1 };

    const headers = monthly
      ? ['Sl', 'EID', 'Name', sec.detailLabel, ...x.dates.map((d) => String(d.getUTCDate())), ...totalsCols]
      : ['Sl', 'EID', 'Name', sec.detailLabel, 'Status', 'Marked by', 'Time'];
    const hr = ws.addRow(headers);
    hr.eachCell((cell, i) => {
      cell.font = { bold: true, size: 9, color: { argb: 'FF' + FOREST } };
      cell.fill = fill(monthly && i > FIXED && i <= FIXED + nDays && isSunday(x.dates[i - FIXED - 1]) ? 'E3D6C2' : SAND);
      cell.alignment = { horizontal: i <= FIXED && i > 1 ? 'left' : 'center', vertical: 'middle' };
      cell.border = thin;
    });

    sec.people.forEach((p, idx) => {
      if (monthly) {
        const pc = counts([p]);
        const row = ws.addRow([
          idx + 1,
          p.eid ?? '',
          p.name,
          p.detail,
          ...p.days.map((d) => code(d.status)),
          ...codes.map((s) => pc[s]),
          daysWorked(pc),
        ]);
        row.eachCell({ includeEmpty: true }, (cell, i) => {
          cell.border = thin;
          cell.font = { size: 9 };
          if (i > FIXED && i <= FIXED + nDays) {
            const st = p.days[i - FIXED - 1].status;
            cell.alignment = { horizontal: 'center' };
            if (st) {
              cell.fill = fill(colorOf(st).bg);
              cell.font = { size: 8, bold: true, color: { argb: 'FF' + colorOf(st).fg } };
            } else if (isSunday(x.dates[i - FIXED - 1])) cell.fill = fill('F6F1E8');
          } else if (i > FIXED + nDays) {
            cell.alignment = { horizontal: 'center' };
            cell.font = { size: 9, bold: i === colCount };
            if (i === colCount) cell.fill = fill('EEF6EE');
          } else if (i === 1) cell.alignment = { horizontal: 'center' };
        });
      } else {
        const d = p.days[0];
        const row = ws.addRow([idx + 1, p.eid ?? '', p.name, p.detail, label(d.status), d.by ?? '', fmtTime(d.at)]);
        row.eachCell({ includeEmpty: true }, (cell, i) => {
          cell.border = thin;
          cell.font = { size: 10 };
          if (idx % 2 === 1) cell.fill = fill('FAFBF8');
          if (i === 1) cell.alignment = { horizontal: 'center' };
          if (i === 2) cell.font = { size: 9, color: { argb: 'FF67706A' } };
          if (i === 5) {
            cell.alignment = { horizontal: 'center' };
            cell.fill = fill(colorOf(d.status).bg);
            cell.font = { size: 10, bold: true, color: { argb: 'FF' + colorOf(d.status).fg } };
          }
          if (i >= 6) cell.font = { size: 9, color: { argb: 'FF67706A' } };
        });
      }
    });

    const foot = ws.addRow([
      monthly ? `Total — ${parts(sc)}` : `Total — ${parts(sc)} · ${sc.BLANK} not marked`,
    ]);
    ws.mergeCells(foot.number, 1, foot.number, colCount);
    foot.getCell(1).font = { bold: true, size: 9, color: { argb: 'FF' + FOREST } };
    foot.getCell(1).fill = fill('EEF6EE');
    foot.getCell(1).alignment = { horizontal: 'right' };
    ws.addRow([]);
  }

  const gen = ws.addRow([`Generated ${fmtTime(new Date())}`]);
  gen.getCell(1).font = { italic: true, size: 8, color: { argb: 'FF8A918C' } };
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

// ---------------------------------------------------------------------------
// PDF (HTML rendered by Puppeteer)
// ---------------------------------------------------------------------------
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const hex = (s: string) => '#' + s;

export function attendanceHtml(x: AttendanceExport, companyName: string, logoDataUri: string | null): string {
  const monthly = x.type === 'monthly';
  const codes = x.codes ?? DEFAULT_CODES;
  const all = x.sections.flatMap((s) => s.people);
  const tot = counts(all);
  const chip = (s: string, text: string, n: number) =>
    `<div class="chip" style="background:${hex(COLORS[s].bg)};color:${hex(COLORS[s].fg)}"><b>${n}</b><span>${text}</span></div>`;

  const chips = [
    `<div class="chip total"><b>${all.length}</b><span>People</span></div>`,
    ...codes.map((s) => chip(s, monthly ? `${s === 'LATE_PRESENT' ? 'LP' : STATUS_LABEL[s]} days` : longName(s), tot[s])),
    ...(monthly ? [] : [chip('BLANK', 'Not marked', tot.BLANK)]),
  ].join('');

  const sectionsHtml = x.sections
    .map((sec) => {
      const sc = counts(sec.people);
      const secSummary = `${codes.map((s) => `${sc[s]} ${STATUS_CODE[s]}`).join(' · ')}${monthly ? '' : ` · ${sc.BLANK} not marked`}`;
      let table: string;
      if (monthly) {
        const head = x.dates
          .map((d) => `<th class="day${isSunday(d) ? ' sun' : ''}">${d.getUTCDate()}<small>${'SMTWTFS'[d.getUTCDay()]}</small></th>`)
          .join('');
        const body = sec.people
          .map((p, i) => {
            const pc = counts([p]);
            const cells = p.days
              .map((d, j) => {
                if (!d.status) return `<td class="day${isSunday(x.dates[j]) ? ' sun' : ''}"></td>`;
                const col = colorOf(d.status);
                return `<td class="day mark" style="background:${hex(col.bg)};color:${hex(col.fg)}">${code(d.status)}</td>`;
              })
              .join('');
            return `<tr><td class="c">${i + 1}</td><td class="eid">${esc(p.eid ?? '')}</td><td class="name">${esc(p.name)}</td><td class="det">${esc(p.detail)}</td>${cells}${codes
              .map((s) => `<td class="t">${pc[s]}</td>`)
              .join('')}<td class="t days">${
              daysWorked(pc)
            }</td></tr>`;
          })
          .join('');
        table = `<table class="grid"><thead><tr><th class="c">Sl</th><th class="eid">EID</th><th class="name">Name</th><th class="det">${sec.detailLabel}</th>${head}${codes.map((s) => `<th class="t">${STATUS_CODE[s]}</th>`).join('')}<th class="t days">Days</th></tr></thead><tbody>${body}</tbody></table>`;
      } else {
        const body = sec.people
          .map((p, i) => {
            const d = p.days[0];
            const col = colorOf(d.status);
            return `<tr><td class="c">${i + 1}</td><td class="muted">${esc(p.eid ?? '')}</td><td>${esc(p.name)}</td><td>${esc(
              p.detail
            )}</td><td class="c"><span class="pill" style="background:${hex(col.bg)};color:${hex(col.fg)}">${label(d.status)}</span></td><td class="muted">${esc(
              d.by ?? ''
            )}</td><td class="muted">${fmtTime(d.at)}</td></tr>`;
          })
          .join('');
        table = `<table class="list"><thead><tr><th class="c" style="width:28px">Sl</th><th style="width:95px">EID</th><th style="width:26%">Name</th><th style="width:21%">${sec.detailLabel}</th><th class="c" style="width:90px">Status</th><th>Marked by</th><th style="width:105px">Time</th></tr></thead><tbody>${body}</tbody></table>`;
      }
      return `<section><div class="band"><span>${esc(sec.title)} <small>(${sec.people.length})</small></span><span class="bs">${secSummary}</span></div>${table}</section>`;
    })
    .join('');

  const legend = codes
    .map((s) => `<span class="lg"><i style="background:${hex(COLORS[s].bg)};color:${hex(COLORS[s].fg)}">${STATUS_CODE[s]}</i>${longName(s)}</span>`)
    .join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1d261f; margin: 0; font-size: ${monthly ? '8pt' : '9.5pt'}; }
  header { display: flex; align-items: center; gap: 14px; padding-bottom: 10px; border-bottom: 3px solid ${hex(GREEN)}; }
  header img { height: 48px; }
  header .co { font-size: 15pt; font-weight: 700; color: ${hex(FOREST)}; }
  header .ti { font-size: 11pt; color: #6a4b33; margin-top: 2px; }
  header .ti b { color: ${hex(GOLD)}; }
  .chips { display: flex; gap: 8px; margin: 12px 0 6px; flex-wrap: wrap; }
  .chip { border-radius: 8px; padding: 6px 12px; display: flex; flex-direction: column; min-width: 78px; }
  .chip b { font-size: 14pt; line-height: 1.1; }
  .chip span { font-size: 7.5pt; text-transform: uppercase; letter-spacing: .04em; }
  .chip.total { background: ${hex(FOREST)}; color: #fff; }
  .legend { margin: 4px 0 10px; font-size: 7.5pt; color: #67706a; }
  .lg { margin-right: 12px; display: inline-flex; align-items: center; gap: 4px; }
  .lg i { font-style: normal; font-weight: 700; padding: 1px 5px; border-radius: 3px; }
  section { margin-bottom: 12px; page-break-inside: auto; }
  .band { background: linear-gradient(90deg, ${hex(FOREST)}, ${hex(GREEN)}); color: #fff; padding: 5px 10px; border-radius: 6px 6px 0 0; display: flex; justify-content: space-between; font-weight: 600; }
  .band small { font-weight: 400; opacity: .85; }
  .band .bs { font-weight: 400; font-size: .9em; opacity: .9; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  td, th { overflow: hidden; text-overflow: ellipsis; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th { background: ${hex(SAND)}; color: ${hex(FOREST)}; font-weight: 600; text-align: left; padding: 4px 6px; border: 1px solid #ddd6c8; }
  td { padding: 4px 6px; border: 1px solid #e3e6e0; }
  .list tbody tr:nth-child(even) td { background: #fafbf8; }
  .c { text-align: center; }
  .muted { color: #67706a; font-size: .9em; }
  em { color: #8a4b00; font-size: .85em; }
  .pill { display: inline-block; min-width: 60px; padding: 2px 8px; border-radius: 10px; font-weight: 700; font-size: .9em; }
  .grid th, .grid td { padding: 2px 3px; }
  .grid .c { width: 20px; }
  .grid .eid { width: 62px; color: #67706a; white-space: nowrap; font-size: 6.5pt; }
  .grid .name { width: 135px; white-space: nowrap; }
  .grid .det { width: 95px; color: #67706a; white-space: nowrap; }
  .grid th.day { text-align: center; font-size: 7pt; padding: 2px 0; }
  .grid th.day small { display: block; font-weight: 400; font-size: 6pt; opacity: .7; }
  .grid td.day { text-align: center; padding: 2px 0; font-size: 6.5pt; }
  .grid .sun { background: #f6f1e8; }
  .grid td.mark { font-weight: 700; }
  .grid .t { text-align: center; width: 21px; font-weight: 600; }
  .grid .days { width: 34px; }
  .grid .days { background: #eef6ee; color: ${hex(FOREST)}; }
  footer { margin-top: 10px; font-size: 7pt; color: #8a918c; display: flex; justify-content: space-between; }
  </style></head><body>
  <header>${logoDataUri ? `<img src="${logoDataUri}" />` : ''}<div><div class="co">${esc(companyName)}</div><div class="ti">${esc(headingOf(x))} — <b>${esc(x.title)}</b></div></div></header>
  <div class="chips">${chips}</div>
  <div class="legend">${legend}${monthly ? `<span class="lg">Days = Present + LP + ½ Half Day</span>` : ''}</div>
  ${sectionsHtml}
  <footer><span>Generated ${fmtTime(new Date())}</span><span>${esc(companyName)}</span></footer>
  </body></html>`;
}
