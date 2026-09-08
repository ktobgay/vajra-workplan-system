import { BrandSettings } from '@prisma/client';
import { StandingAssignmentGroup } from './standingWorkAssignments';

type DistWorker = {
  name: string;
  nationality: string;
  designation: string;
  dietPreference: string | null;
  onLongLeave: boolean;
};

type DistributionForPdf = {
  distributionDate: Date;
  projectName: string;
  compiledBy: { name: string; designation: string | null } | null;
  groups: {
    siteLocation: string;
    topicId: string | null;
    outOfArea: boolean;
    driverVehicle: { driverName: string; vehicle: string | null } | null;
    remarks: string[];
    tools: { quantityUsed: number; tool: { name: string } }[];
    workers: {
      onLeave: boolean;
      worker: DistWorker;
    }[];
  }[];
  // Every active Worker in Master Data not dispatched to a group today —
  // still listed so the roster always reflects the full workforce. Excludes
  // driver/operator workers and long-leave workers, which get their own
  // blocks below (in that order) instead of mixing into this one.
  unassignedWorkers: DistWorker[];
  // Active Worker.isDriver workers not dispatched today (not the separate
  // DriverVehicle master list) — their Site Location, Work Description, and
  // Materials & Equipment columns merge into one "Responsible for any site
  // locals" cell instead of the usual "Not yet assigned" treatment. Rendered
  // after unassignedWorkers but before unassignedLongLeaveWorkers.
  unassignedDriverWorkers: DistWorker[];
  // Every unassigned worker on long-term leave (driver or not) — always the
  // very last block on the roster.
  unassignedLongLeaveWorkers: DistWorker[];
  // Recurring standing-duty workers (see standingWorkAssignments.ts) —
  // already resolved against Master Data and filtered down to whoever
  // isn't dispatched to a real group today, by the caller.
  standingAssignments: { group: StandingAssignmentGroup; workers: DistWorker[] }[];
};

function esc(s: string | null | undefined) {
  if (!s) return '';
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function fmtDate(d: Date) {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}

function bulletList(items: string[]) {
  if (!items || items.length === 0) return '';
  if (items.length === 1) return esc(items[0]);
  return `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
}

function driverLabel(dv: DistributionForPdf['groups'][number]['driverVehicle']) {
  if (!dv) return '--NA--';
  return dv.vehicle ? `${esc(dv.driverName)} (${esc(dv.vehicle)})` : esc(dv.driverName);
}

function dietLabel(d: string | null) {
  if (d === 'VEG') return 'Veg';
  if (d === 'NON_VEG') return 'Non-Veg';
  return '—';
}

// designationColspan absorbs the Diet column's width (2 instead of 1) for
// rows where no separate Diet cell is rendered at all — see showDietSlot
// below. Keeps every row's total column count matching the header
// regardless of whether this particular row gets a Diet cell.
function workerCells(w: DistWorker, red: boolean, designationColspan = 1) {
  const style = red ? ' style="color:#c0392b;"' : '';
  const colspanAttr = designationColspan > 1 ? ` colspan="${designationColspan}"` : '';
  return `<td${style}>${esc(w.name)}</td>
           <td${style}>${w.nationality === 'FOREIGN_WORKER' ? 'Foreign Worker' : 'National'}</td>
           <td${style}${colspanAttr}>${esc(w.designation)}</td>`;
}

// Diet is only meaningful for out-of-area sites where meals are provided.
// The column is dropped entirely from the PDF unless at least one group that
// day is marked out-of-area (see `anyOutOfArea` below) — but even then, a
// separate Diet cell is only rendered for rows belonging to an out-of-area
// group (or unset, showing "—"). Rows for any other group, and every
// "Not yet assigned" row, get no Diet cell at all — the Designation cell
// simply spans both columns (see workerCells' designationColspan) so there
// is no diet column presence for them whatsoever, not even a blank cell.
function dietCell(diet: string | null, red: boolean) {
  const style = red ? ' style="color:#c0392b;"' : '';
  return `<td${style}>${dietLabel(diet)}</td>`;
}

function blankDietCell(red: boolean) {
  const style = red ? ' style="color:#c0392b;"' : '';
  return `<td${style}></td>`;
}

export function buildWorkDistributionHtml(dist: DistributionForPdf, brand: BrandSettings, logoDataUri: string | null) {
  const anyOutOfArea = dist.groups.some((g) => g.outOfArea);

  // Several units can dispatch to the exact same shared Topic/site (see the
  // shared Project/Topic model) — each still keeps its own separate
  // WorkDistributionGroup so manpower/OT/tools stay independently owned per
  // unit, but on the printed roster those used to appear as fully separate
  // row-blocks repeating the same Site Location. Cluster groups sharing a
  // real topicId into one combined row-block instead: Driver Name & Vehicle,
  // Site Location, Work Description and Materials & Equipment all merge into
  // one shared cell (rowspan across every worker from every group in the
  // cluster), while each worker's own row (and their own Diet-column
  // presence, which still depends on their own originating group's
  // out-of-area flag) stays exactly as before. Only real Topic-linked groups
  // (topicId set) ever cluster; legacy free-text groups (topicId null)
  // always render standalone, same rule as the on-screen combined card.
  type DistGroup = DistributionForPdf['groups'][number];
  const groupClusters: DistGroup[][] = [];
  const clusterByTopicId = new Map<string, DistGroup[]>();
  for (const g of dist.groups) {
    if (g.topicId) {
      let cluster = clusterByTopicId.get(g.topicId);
      if (!cluster) {
        cluster = [];
        clusterByTopicId.set(g.topicId, cluster);
        groupClusters.push(cluster);
      }
      cluster.push(g);
    } else {
      groupClusters.push([g]);
    }
  }

  let slNo = 0;
  const groupRowsHtml = groupClusters
    .map((cluster) => {
      const allWorkers = cluster.flatMap((g) => g.workers.map((w) => ({ ...w, group: g })));
      const workerCount = allWorkers.length || 1;
      // driverLabel() already HTML-escapes its own output — join these
      // directly rather than through bulletList() (which would escape a
      // second time).
      const driverLabels = Array.from(new Set(cluster.map((g) => driverLabel(g.driverVehicle))));
      const driverCellContent =
        driverLabels.length <= 1 ? driverLabels[0] ?? '--NA--' : `<ul>${driverLabels.map((d) => `<li>${d}</li>`).join('')}</ul>`;
      const combinedRemarks = cluster.flatMap((g) => g.remarks);
      const combinedTools = cluster.flatMap((g) => g.tools);
      const toolsLabel =
        combinedTools.length > 0
          ? bulletList(combinedTools.map((t) => `${t.tool.name} (${t.quantityUsed})`))
          : '--NA--';
      const siteLocation = cluster[0].siteLocation;

      const rowsSource = allWorkers.length > 0 ? allWorkers : [null];
      const workerRows = rowsSource.map((entry, i) => {
        slNo += 1;
        const group = entry ? entry.group : cluster[0];
        // A separate Diet cell only exists for rows whose own originating
        // group is out-of-area — every other row absorbs that column width
        // into Designation instead, so the Diet column has no presence for
        // it at all, regardless of what other groups in this cluster are.
        const showDietSlot = anyOutOfArea && group.outOfArea;
        const designationColspan = anyOutOfArea && !group.outOfArea ? 2 : 1;
        const red = !!entry && (entry.onLeave || entry.worker.onLongLeave);
        const nameCell = entry
          ? workerCells(entry.worker, red, designationColspan)
          : `<td colspan="${2 + designationColspan}" style="color:#999;">-No workers added yet-</td>`;
        const dietTd = !showDietSlot ? '' : entry ? dietCell(entry.worker.dietPreference, red) : blankDietCell(red);
        const groupCells =
          i === 0
            ? `<td rowspan="${workerCount}">${driverCellContent}</td>
               <td rowspan="${workerCount}">${esc(siteLocation)}</td>
               <td rowspan="${workerCount}">${bulletList(combinedRemarks)}</td>
               <td rowspan="${workerCount}">${toolsLabel}</td>`
            : '';
        return `<tr><td>${slNo}</td>${nameCell}${dietTd}${groupCells}</tr>`;
      });
      return workerRows.join('');
    })
    .join('');

  // Standing-duty groups (Kitchen, drivers, VCSC-1 transfer, RV-JV project…)
  // — fixed content, never out of area, so same Diet-absorption rule as any
  // other non-out-of-area group. Rendered right after the real dispatched
  // groups and before "Not yet assigned"/long-leave.
  const standingDesignationColspan = anyOutOfArea ? 2 : 1;
  const standingRowsHtml = dist.standingAssignments
    .filter((sa) => sa.workers.length > 0)
    .map(({ group, workers }) => {
      const count = workers.length;
      // Consecutive workers who resolve to the same driver-cell text (their
      // own plate, or none) get merged into one rowspan run — this alone
      // reproduces every pattern needed: a fully shared blank/uniform cell,
      // a fully individual cell per worker, or a mix of both in one group.
      const driverTextFor = (name: string) => group.driverPlates?.[name] ?? group.uniformDriver ?? '';
      const driverRuns: { text: string; count: number }[] = [];
      for (const w of workers) {
        const text = driverTextFor(w.name);
        const last = driverRuns[driverRuns.length - 1];
        if (last && last.text === text) last.count += 1;
        else driverRuns.push({ text, count: 1 });
      }
      const combinedColspan = group.mergeDriverIntoText ? 3 : 2;
      const combinedCell = `<td rowspan="${count}" colspan="${combinedColspan}">${bulletList(group.combinedLines)}</td>`;
      const materialsCell = `<td rowspan="${count}">--NA--</td>`;

      let driverRunIdx = 0;
      let driverRunRemaining = group.mergeDriverIntoText ? 0 : driverRuns[0]?.count ?? 0;
      const rows = workers.map((w, i) => {
        slNo += 1;
        const red = w.onLongLeave;
        const nameCell = workerCells(w, red, standingDesignationColspan);
        let driverCell = '';
        if (!group.mergeDriverIntoText) {
          if (driverRunRemaining === driverRuns[driverRunIdx].count) {
            // First row of this run — emit the (possibly rowspan'd) cell.
            driverCell = `<td rowspan="${driverRuns[driverRunIdx].count}">${esc(driverRuns[driverRunIdx].text)}</td>`;
          }
          driverRunRemaining -= 1;
          if (driverRunRemaining === 0 && driverRunIdx < driverRuns.length - 1) {
            driverRunIdx += 1;
            driverRunRemaining = driverRuns[driverRunIdx].count;
          }
        }
        const trailingCells = i === 0 ? `${driverCell}${combinedCell}${materialsCell}` : driverCell;
        return `<tr><td>${slNo}</td>${nameCell}${trailingCells}</tr>`;
      });
      return rows.join('');
    })
    .join('');

  // Unassigned workers aren't dispatched to any group, so they're never
  // "out of area" — same as any other non-out-of-area group, they absorb the
  // Diet column into Designation instead of getting a Diet cell. Shared by
  // all three trailing blocks below.
  const unassignedDesignationColspan = anyOutOfArea ? 2 : 1;

  // The plain "Not yet assigned" treatment — used for both the regular
  // unassigned pool and the long-leave pool, as two separate blocks (with
  // the driver/operator block sandwiched between them), so each keeps its
  // own accurate rowspan count.
  function notYetAssignedBlock(workers: DistWorker[]) {
    if (workers.length === 0) return '';
    const count = workers.length;
    return workers
      .map((w, i) => {
        slNo += 1;
        const red = w.onLongLeave;
        const groupCells =
          i === 0
            ? `<td rowspan="${count}">--NA--</td>
               <td rowspan="${count}">Not yet assigned</td>
               <td rowspan="${count}"></td>
               <td rowspan="${count}"></td>`
            : '';
        return `<tr><td>${slNo}</td>${workerCells(w, red, unassignedDesignationColspan)}${groupCells}</tr>`;
      })
      .join('');
  }

  const unassignedRowsHtml = notYetAssignedBlock(dist.unassignedWorkers);

  // Unassigned driver/operator workers (Worker.isDriver) — not tied to any
  // site today, so Site Location, Work Description, and Materials &
  // Equipment all merge into one wide cell instead of the usual mostly-blank
  // ones. Placed after the regular pool but before long-leave.
  const unassignedDriverCount = dist.unassignedDriverWorkers.length || 1;
  const unassignedDriverRowsHtml = (dist.unassignedDriverWorkers.length > 0 ? dist.unassignedDriverWorkers : null)
    ? dist.unassignedDriverWorkers
        .map((w, i) => {
          slNo += 1;
          const groupCells =
            i === 0
              ? `<td rowspan="${unassignedDriverCount}">--NA--</td>
                 <td rowspan="${unassignedDriverCount}" colspan="3">Responsible for any site locals</td>`
              : '';
          return `<tr><td>${slNo}</td>${workerCells(w, w.onLongLeave, unassignedDesignationColspan)}${groupCells}</tr>`;
        })
        .join('')
    : '';

  const unassignedLongLeaveRowsHtml = notYetAssignedBlock(dist.unassignedLongLeaveWorkers);

  const rowsHtml = groupRowsHtml + standingRowsHtml + unassignedRowsHtml + unassignedDriverRowsHtml + unassignedLongLeaveRowsHtml;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page { size: A4 landscape; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body {
    font-family: 'EB Garamond', Garamond, 'Times New Roman', Georgia, serif;
    color: #1a1a1a;
    font-size: 10.5pt;
    line-height: 1.35;
  }
  .header {
    display: flex;
    align-items: center;
    gap: 14px;
    border-bottom: 3px solid ${brand.colorPrimaryGreen};
    padding-bottom: 10px;
    margin-bottom: 14px;
  }
  .header img { width: 40px; height: 40px; object-fit: contain; }
  .header .company { font-size: 12pt; font-weight: bold; color: ${brand.colorPrimaryBrown}; }
  h1 { font-size: 14pt; text-align: center; margin: 0 0 14px 0; color: ${brand.colorPrimaryBrown}; }
  table.roster { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
  table.roster th, table.roster td {
    border: 1px solid #444;
    padding: 4px 6px;
    text-align: left;
    vertical-align: top;
  }
  table.roster th { background: ${brand.colorSecondary4}; text-align: center; }
  table.roster ul { margin: 0; padding-left: 14px; }
  .footer-note { margin-top: 26px; font-size: 9.5pt; }
  .footer-note .label { color: #555; margin-bottom: 4px; }
</style>
</head>
<body>
  <div class="header">
    ${logoDataUri ? `<img src="${logoDataUri}" />` : ''}
    <div class="company">${esc(brand.companyName)}</div>
  </div>

  <h1>Work Distribution for ${fmtDate(dist.distributionDate)}</h1>

  <table class="roster">
    <thead>
      <tr>
        <th>Sl.No</th>
        <th>Name</th>
        <th>National</th>
        <th>Designation</th>
        ${anyOutOfArea ? '<th>Diet</th>' : ''}
        <th>Driver Name &amp; Vehicle</th>
        <th>Site Location</th>
        <th>Work Description</th>
        <th>Materials &amp; Equipment</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml || `<tr><td colspan="${anyOutOfArea ? 9 : 8}" style="color:#999;">-No workers in Master Data yet-</td></tr>`}
    </tbody>
  </table>

  <div class="footer-note">
    <div class="label">Note: Names in red are on leave (today) or on long leave.</div>
  </div>
</body>
</html>`;
}
