import { BrandSettings } from '@prisma/client';
import { formatTime12h } from './format';
import { purposeNamesWorkItem } from './requisitionPurpose';

type PlanForPdf = {
  projectName: string;
  meetingDate: Date;
  startTime: string | null;
  endTime: string | null;
  venue: string | null;
  sods: { user: { name: string; designation: string | null } }[];
  attendees: { name: string; designation: string | null }[];
  entries: {
    section: string;
    topic: string | null;
    topicId: string | null;
    discussionPoints: string[];
    manpowerLines: string[];
    actionResponsible: string | null;
    orgNode: { id: string; name: string } | null;
    manpowerRequisitions: {
      manpowerLabel: string;
      quantity: number;
      purpose: string | null;
      targetOrgNode: { name: string };
    }[];
    items: { text: string; manpowerLines: string[] }[];
  }[];
};

function esc(s: string | null | undefined) {
  if (!s) return '';
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// meetingDate is the day the plan covers (UTC midnight); the meeting itself
// is held the day before — the PDF shows that as "Date of Meeting".
function fmtDate(d: Date) {
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
    .format(d)
    .replace(/\//g, '/');
}

function bulletList(items: string[]) {
  if (!items || items.length === 0) return '';
  return `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
}

/** Renders a simple Topic/Discussion/Action table — used by Agenda 1, 3, and 4
 * so all three look identical in the PDF. */
/** Agenda 4 is one shared TBM row: Topic "TBM", every announcement anyone
 * added as its Discussion, and the day's SOD as Action/Responsibility. */
function renderAnnouncement(rows: PlanForPdf['entries'], sodNames: string) {
  const points = rows.flatMap((e) => e.discussionPoints).filter((p) => p.trim());
  return `<tr>
        <td>TBM</td>
        <td>${points.length > 0 ? bulletList(points) : '-None-'}</td>
        <td>${sodNames ? esc(sodNames) : '-None-'}</td>
      </tr>`;
}

function renderPlanTable(rows: PlanForPdf['entries']) {
  if (rows.length === 0) {
    return `<tr><td>-None-</td><td>-None-</td><td>-None-</td></tr>`;
  }
  return rows
    .map(
      (e) => `<tr>
        <td>${esc(e.topic)}</td>
        <td>${bulletList(e.discussionPoints)}</td>
        <td>${esc(e.actionResponsible)}</td>
      </tr>`
    )
    .join('');
}

type PrintRow = { discussion: string[]; action: string[]; note?: string; matchable: boolean };

/**
 * An Agenda 2 entry's printed rows: one per work item, beside its own
 * manpower (an entry from before per-item entry is a single row, as it always
 * was; an entry with no work items at all has none). A requisition from
 * another unit prints as "<type> (<n>)" in Action/Responsibility, beside its
 * "For" in Discussion: it joins the row whose work item that "For" names
 * (exactly, or one containing the other), else gets a row of its own, shared
 * with other requisitions for the same "For". The entry's action note goes
 * under its last row.
 */
function entryRows(e: PlanForPdf['entries'][number]): PrintRow[] {
  const rows: PrintRow[] =
    e.items.length > 0
      ? e.items.map((it) => ({ discussion: [it.text], action: [...it.manpowerLines], matchable: true }))
      : e.discussionPoints.length > 0 || e.manpowerLines.length > 0
        ? [{ discussion: e.discussionPoints, action: [...e.manpowerLines], matchable: false }]
        : [];

  const findRow = (purpose: string) => {
    const candidates = rows.filter((r) => r.matchable);
    const match = (r: PrintRow) => purposeNamesWorkItem(purpose, r.discussion[0] ?? '');
    return candidates.find((r) => match(r) === 'exact') ?? candidates.find((r) => match(r) === 'contains');
  };
  for (const r of e.manpowerRequisitions) {
    const line = `${r.manpowerLabel} (${r.quantity})`;
    const purpose = (r.purpose ?? '').trim();
    const row = findRow(purpose);
    if (row) row.action.push(line);
    else rows.push({ discussion: purpose ? [purpose] : [], action: [line], matchable: true });
  }

  if (e.actionResponsible) {
    if (rows.length === 0) rows.push({ discussion: [], action: [], matchable: false });
    rows[rows.length - 1].note = e.actionResponsible;
  }
  return rows;
}

/** Groups Work Distribution entries under their Topic/Section, matching the
 * "New carpentry shed / bullets / manpower" layout of the source template.
 * Several units can share the exact same Topic/Section (see the shared
 * Project/Topic model) — combined here under one Topic cell spanning every
 * contributing unit's rows, matching the on-screen combined-card treatment.
 * Only real Topic-linked entries (topicId set) ever combine; legacy free-text
 * entries (topicId null) always print their own block, never merged on text
 * coincidence. */
function renderWorkDistribution(entries: PlanForPdf['entries'], colorMap: Record<string, string>) {
  const rows = entries.filter((e) => e.section === 'WORK_DISTRIBUTION');
  if (rows.length === 0) {
    return `<tr><td>-None-</td><td>-None-</td><td>-None-</td></tr>`;
  }

  type Group = { label: string; entries: typeof rows };
  const groups: Group[] = [];
  const groupByTopicId = new Map<string, Group>();
  for (const e of rows) {
    if (e.topicId) {
      let g = groupByTopicId.get(e.topicId);
      if (!g) {
        g = { label: e.topic || '', entries: [] };
        groupByTopicId.set(e.topicId, g);
        groups.push(g);
      }
      g.entries.push(e);
    } else {
      groups.push({ label: e.topic || '', entries: [e] });
    }
  }

  return groups
    .map((g) => {
      const entryRowList = g.entries.flatMap(entryRows);
      // Every entry empty — still print the Topic/Section once.
      const rows = entryRowList.length > 0 ? entryRowList : [{ discussion: [], action: [], matchable: false } as PrintRow];
      // A single unit's org color only makes sense for a single-unit row —
      // a combined row spans multiple units, so it gets no left-border color.
      const singleOrgNode = g.entries.length === 1 ? g.entries[0].orgNode : null;
      const color = singleOrgNode ? colorMap[singleOrgNode.id] : undefined;
      const style = color ? ` style="border-left: 4px solid ${color};"` : '';
      return rows
        .map(
          (r, i) => `<tr>
        ${i === 0 ? `<td${style} rowspan="${rows.length}">${esc(g.label)}</td>` : ''}
        <td>${bulletList(r.discussion)}</td>
        <td>${bulletList(r.action)}${r.note ? `<div>${esc(r.note)}</div>` : ''}</td>
      </tr>`
        )
        .join('');
    })
    .join('');
}

export function buildWorkPlanHtml(
  plan: PlanForPdf,
  brand: BrandSettings,
  logoDataUri: string | null,
  colorMap: Record<string, string> = {}
) {
  const driversRows = plan.entries.filter((e) => e.section === 'DRIVERS_OPERATORS');
  const otherRows = plan.entries.filter((e) => e.section === 'OTHER_DISCUSSION');
  const announcementRows = plan.entries.filter((e) => e.section === 'ANNOUNCEMENT');

  const sodLabel = plan.sods.length
    ? plan.sods.map((s) => `${esc(s.user.name)}${s.user.designation ? ', ' + esc(s.user.designation) : ''}`).join('; ')
    : '';

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page { size: A4; margin: 20mm 16mm; }
  * { box-sizing: border-box; }
  body {
    font-family: 'EB Garamond', Garamond, 'Times New Roman', Georgia, serif;
    color: #1a1a1a;
    font-size: 11.5pt;
    line-height: 1.4;
  }
  .header {
    display: flex;
    align-items: center;
    gap: 14px;
    border-bottom: 3px solid ${brand.colorPrimaryGreen};
    padding-bottom: 10px;
    margin-bottom: 16px;
  }
  .header img { width: 46px; height: 46px; object-fit: contain; }
  .header .company { font-size: 13pt; font-weight: bold; color: ${brand.colorPrimaryBrown}; }
  h1 {
    font-size: 15pt;
    margin: 0 0 14px 0;
    color: ${brand.colorPrimaryBrown};
  }
  table.meta {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 14px;
    font-size: 11pt;
  }
  table.meta td { padding: 3px 4px; vertical-align: top; }
  table.meta td.label { font-weight: bold; width: 22%; }
  .agenda-title {
    font-weight: bold;
    background: ${brand.colorSecondary1};
    color: #fff;
    padding: 4px 8px;
    margin: 16px 0 8px 0;
  }
  ol.agenda { margin: 0 0 10px 18px; padding: 0; }
  table.plan {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 4px;
    font-size: 10.5pt;
  }
  table.plan th, table.plan td {
    border: 1px solid #444;
    padding: 5px 7px;
    text-align: left;
    vertical-align: top;
  }
  table.plan th { background: ${brand.colorSecondary4}; }
  table.plan ul { margin: 0; padding-left: 16px; }
  /* Flow into columns instead of one tall single-column list running down
     the page with the whole right half blank — numbering (ol) stays correct
     across columns since it's still one flat list, just reflowed. */
  .attendees ol {
    margin: 0;
    padding-left: 18px;
    column-count: 3;
    column-gap: 22px;
  }
  .attendees li { break-inside: avoid; }
  .footer-note { margin-top: 22px; font-size: 9.5pt; color: #555; }
</style>
</head>
<body>
  <div class="header">
    ${logoDataUri ? `<img src="${logoDataUri}" />` : ''}
    <div class="company">${esc(brand.companyName)}</div>
  </div>

  <h1>Work Plan for ${fmtDate(plan.meetingDate)}</h1>

  <div><strong>Meeting Information:</strong></div>
  <table class="meta">
    <tr>
      <td class="label">Project Name</td><td>${esc(plan.projectName)}</td>
      <td class="label">Date of Meeting</td><td>${fmtDate(new Date(plan.meetingDate.getTime() - 24 * 60 * 60 * 1000))}</td>
    </tr>
    <tr>
      <td class="label">Start Time</td><td>${esc(formatTime12h(plan.startTime))}</td>
      <td class="label">End Time</td><td>${esc(formatTime12h(plan.endTime))}</td>
    </tr>
    <tr>
      <td class="label">Minutes prepared by</td><td>${sodLabel}</td>
      <td class="label">Venue</td><td>${esc(plan.venue)}</td>
    </tr>
  </table>

  <div><strong>Agenda:</strong></div>
  <ol class="agenda">
    <li>Drivers and Operator distribution</li>
    <li>Daily Work Distribution</li>
    <li>Other Discussions</li>
    <li>Announcement</li>
  </ol>

  <div class="attendees">
    <strong>Attendees:</strong>
    <ol>
      ${plan.attendees.map((a) => `<li>${esc(a.name)}${a.designation ? ', ' + esc(a.designation) : ''}</li>`).join('')}
    </ol>
  </div>

  <div><strong>Discussion and Issue:</strong></div>

  <div class="agenda-title">Agenda 1: Drivers and Operators Distribution</div>
  <table class="plan">
    <tr><th>Area of Work</th><th>Work Description</th><th>Manpower</th></tr>
    ${renderPlanTable(driversRows)}
  </table>

  <div class="agenda-title">Agenda 2: Daily Work Distribution</div>
  <table class="plan">
    <tr><th>Area of Work</th><th>Work Description</th><th>Manpower</th></tr>
    ${renderWorkDistribution(plan.entries, colorMap)}
  </table>

  <div class="agenda-title">Agenda 3: Other Discussions</div>
  <table class="plan">
    <tr><th>Topic/Section</th><th>Discussion</th><th>Action/Responsibility</th></tr>
    ${renderPlanTable(otherRows)}
  </table>

  <div class="agenda-title">Agenda 4: Announcement</div>
  <table class="plan">
    <tr><th>Topic/Section</th><th>Discussion</th><th>Action/Responsibility</th></tr>
    ${renderAnnouncement(announcementRows, plan.sods.map((s) => s.user.name).join(', '))}
  </table>

  <div class="footer-note">Generated by Vajra BuildFlow.</div>
</body>
</html>`;
}
