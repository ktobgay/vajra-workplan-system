import { BrandSettings } from '@prisma/client';
import { StandingAssignmentGroup } from './standingWorkAssignments';
import { issuedQuantity, type ToolRequisitionQty } from './toolRequisition';
import type { VehicleStatusRow } from './vehicleStatus';

type DistWorker = {
  name: string;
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
    contact: string | null;
    drivers: { remarks: string | null; driverVehicle: { driverName: string; vehicle: string | null } }[];
    remarks: string[];
    tools: (ToolRequisitionQty & { entryItemId?: string | null; tool: { name: string; specification?: string | null } })[];
    // The work choices (work items, then requisition work); a worker on one
    // (workKey) prints beside it.
    workOptions?: { key: string; label: string }[];
    workers: {
      onLeave: boolean;
      workKey?: string;
      worker: DistWorker;
    }[];
  }[];
  // Every active Worker in Master Data not dispatched to a group today —
  // still listed so the roster always reflects the full workforce. Excludes
  // long-leave workers, which get their own block below instead of mixing
  // into this one.
  unassignedWorkers: DistWorker[];
  // Everyone away today (Leave / Tour per Daily Attendance, long leave, or
  // marked on leave in a group) — printed as their own table.
  leaveWorkers: (DistWorker & { leaveReason: string | null; site: string })[];
  // Recurring standing-duty workers (see standingWorkAssignments.ts) —
  // already resolved against Master Data and filtered down to whoever
  // isn't dispatched to a real group today, by the caller.
  standingAssignments: { group: StandingAssignmentGroup; workers: DistWorker[] }[];
  // Mechanical's day: vehicles marked under maintenance, and vehicles neither
  // deployed to a group nor under maintenance (Idle).
  vehiclesMaintenance: VehicleStatusRow[];
  vehiclesTour?: VehicleStatusRow[];
  vehiclesIdle: VehicleStatusRow[];
};

function esc(s: string | null | undefined) {
  if (!s) return '';
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function fmtDate(d: Date) {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}

// Always bulleted — a single point too, so every cell looks the same.
function bulletList(items: string[]) {
  if (!items || items.length === 0) return '';
  return `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
}

function driverLabel(dv: { driverName: string; vehicle: string | null }) {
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
      // Workers of the same designation print together (designations in the
      // order they first appear, workers in their own order within each).
      type Listed = DistGroup['workers'][number] & { group: DistGroup };
      const byDesig = (list: Listed[]) => {
        const order = new Map<string, number>();
        for (const w of list) {
          const k = (w.worker.designation || '').trim().toLowerCase();
          if (!order.has(k)) order.set(k, order.size);
        }
        return list
          .map((w, i) => ({ w, i, k: order.get((w.worker.designation || '').trim().toLowerCase())! }))
          .sort((a, b) => a.k - b.k || a.i - b.i)
          .map((x) => x.w);
      };
      const listed: Listed[] = cluster.flatMap((g) => g.workers.map((w) => ({ ...w, group: g })));

      // Work Description blocks: each work item that has workers on it gets
      // its own cell beside them; everything else (workers on no item, the
      // remaining items and requisition reasons) shares the last block. With
      // no worker on any item this is one block — the roster as before.
      const choices = cluster.flatMap((g) => g.workOptions ?? []);
      const choiceKeys = new Set(choices.map((c) => c.key));
      const blocks: { key: string; desc: string[]; workers: Listed[] }[] = [];
      const usedTexts = new Set<string>();
      for (const c of choices) {
        const on = listed.filter((w) => w.workKey === c.key);
        if (on.length === 0) continue;
        blocks.push({ key: c.key, desc: [c.label], workers: byDesig(on) });
        usedTexts.add(c.label);
      }
      // A work item with materials but no workers still gets its own row, so its materials print beside it.
      const toolItemKeys = new Set(cluster.flatMap((g) => g.tools).filter((t) => t.entryItemId && issuedQuantity(t) !== 0).map((t) => `item:${t.entryItemId}`));
      for (const c of choices) {
        if (!toolItemKeys.has(c.key) || blocks.some((b) => b.key === c.key)) continue;
        blocks.push({ key: c.key, desc: [c.label], workers: [] });
        usedTexts.add(c.label);
      }
      const rest = byDesig(listed.filter((w) => !w.workKey || !choiceKeys.has(w.workKey)));
      const restDesc = cluster.flatMap((g) => g.remarks).filter((r) => !usedTexts.has(r));
      if (blocks.length === 0 || rest.length > 0 || restDesc.length > 0) blocks.push({ key: '', desc: restDesc, workers: rest });
      const allWorkers = blocks.flatMap((b) => b.workers);
      // A block with no workers still prints one row so its work shows.
      const blockRows = (b: (typeof blocks)[number]) => Math.max(b.workers.length, 1);
      const workerCount = blocks.reduce((n, b) => n + blockRows(b), 0);
      // driverLabel() already HTML-escapes its own output — join these
      // directly rather than through bulletList() (which would escape a
      // second time).
      // Each Driver & Vehicle with its own remark underneath (driverLabel()
      // already escapes its output).
      const driverItems = new Map<string, string[]>();
      for (const d of cluster.flatMap((g) => g.drivers)) {
        const label = driverLabel(d.driverVehicle);
        const notes = driverItems.get(label) ?? [];
        const r = (d.remarks || '').trim();
        if (r && !notes.includes(r)) notes.push(r);
        driverItems.set(label, notes);
      }
      const driverHtml = (label: string, notes: string[]) =>
        label + notes.map((r) => `<div class="cell-note"><b>Remarks:</b> ${esc(r)}</div>`).join('');
      const driverEntries = Array.from(driverItems.entries());
      const driverCellContent =
        driverEntries.length === 0
          ? '--NA--'
          : driverEntries.length === 1
            ? driverHtml(driverEntries[0][0], driverEntries[0][1])
            : `<ul>${driverEntries.map(([l, n]) => `<li>${driverHtml(l, n)}</li>`).join('')}</ul>`;
      const contacts = Array.from(new Set(cluster.map((g) => g.contact).filter((c): c is string => !!c)));
      const contactHtml = contacts.length ? `<div class="cell-note"><b>Contact:</b> ${contacts.map(esc).join(', ')}</div>` : '';
      // Issued quantity once Store & Procurement has issued it, the requested
      // one until then; a line issued as 0 isn't going out at all.
      const combinedTools = cluster.flatMap((g) => g.tools).filter((t) => issuedQuantity(t) !== 0);
      const toolText = (t: (typeof combinedTools)[number]) => `${t.tool.name}${t.tool.specification ? ' — ' + t.tool.specification : ''} (${issuedQuantity(t) ?? t.quantityRequested})`;
      const toolsLabel = combinedTools.length > 0 ? bulletList(combinedTools.map(toolText)) : '--NA--';
      // Once materials name their work item, each work item's block shows its own materials;
      // the last (general) block takes materials with no work item.
      const perItemTools = combinedTools.some((t) => t.entryItemId);
      const blockKeys = new Set(blocks.map((b) => b.key));
      const blockTools = (key: string) => {
        const list = combinedTools.filter((t) => {
          const k = t.entryItemId ? `item:${t.entryItemId}` : '';
          return key ? k === key : !k || !blockKeys.has(k);
        });
        return list.length ? bulletList(list.map(toolText)) : '--NA--';
      };
      const siteLocation = cluster[0].siteLocation;

      let rowIndex = 0;
      const workerRows = blocks.flatMap((block) => {
        const rowsSource: (Listed | null)[] = block.workers.length > 0 ? block.workers : [null];
        return rowsSource.map((entry, j) => {
          slNo += 1;
          const i = rowIndex++;
          const group = entry ? entry.group : cluster[0];
          // A separate Diet cell only exists for rows whose own originating
          // group is out-of-area — every other row absorbs that column width
          // into Designation instead, so the Diet column has no presence for
          // it at all, regardless of what other groups in this cluster are.
          const showDietSlot = anyOutOfArea && group.outOfArea;
          const designationColspan = anyOutOfArea && !group.outOfArea ? 2 : 1;
          const red = !!entry && (entry.onLeave || entry.worker.onLongLeave);
          const emptyText = allWorkers.length === 0 ? '-No workers added yet-' : '-No workers on this work-';
          const nameCell = entry
            ? workerCells(entry.worker, red, designationColspan)
            : `<td colspan="${1 + designationColspan}" style="color:#999;">${emptyText}</td>`;
          const dietTd = !showDietSlot ? '' : entry ? dietCell(entry.worker.dietPreference, red) : blankDietCell(red);
          const leadCells =
            i === 0
              ? `<td rowspan="${workerCount}">${driverCellContent}</td>
               <td rowspan="${workerCount}">${esc(siteLocation)}${contactHtml}</td>`
              : '';
          const descCell = j === 0 ? `<td rowspan="${blockRows(block)}">${bulletList(block.desc)}</td>` : '';
          const toolsCell = perItemTools
            ? j === 0
              ? `<td rowspan="${blockRows(block)}">${blockTools(block.key)}</td>`
              : ''
            : i === 0
              ? `<td rowspan="${workerCount}">${toolsLabel}</td>`
              : '';
          return `<tr><td>${slNo}</td>${nameCell}${dietTd}${leadCells}${descCell}${toolsCell}</tr>`;
        });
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

  const rowsHtml = groupRowsHtml + standingRowsHtml;

  // Same designation together (designations in the order they first appear).
  function byDesignation<T extends { designation: string }>(list: T[]): T[] {
    const order = new Map<string, number>();
    for (const w of list) {
      const k = (w.designation || '').trim().toLowerCase();
      if (!order.has(k)) order.set(k, order.size);
    }
    return list
      .map((w, i) => ({ w, i, k: order.get((w.designation || '').trim().toLowerCase())! }))
      .sort((a, b) => a.k - b.k || a.i - b.i)
      .map((x) => x.w);
  }

  const unassigned = byDesignation(dist.unassignedWorkers);
  const unassignedHtml =
    unassigned.length === 0
      ? ''
      : `<h2 class="sub">Workers Not Assigned <span>(${unassigned.length})</span></h2>
  <table class="roster side">
    <thead><tr><th style="width:50px">Sl.No</th><th>Name</th><th>Designation</th></tr></thead>
    <tbody>${unassigned
      .map((w, i) => `<tr><td>${i + 1}</td><td>${esc(w.name)}</td><td>${esc(w.designation)}</td></tr>`)
      .join('')}</tbody>
  </table>`;

  const onLeave = byDesignation(dist.leaveWorkers);
  const leaveHtml =
    onLeave.length === 0
      ? ''
      : `<h2 class="sub leave">Workers on Leave <span>(${onLeave.length})</span></h2>
  <table class="roster side">
    <thead><tr><th style="width:50px">Sl.No</th><th>Name</th><th>Designation</th><th>Leave</th><th>Was assigned to</th></tr></thead>
    <tbody>${onLeave
      .map(
        (w, i) =>
          `<tr><td>${i + 1}</td><td class="red">${esc(w.name)}</td><td>${esc(w.designation)}</td><td>${esc(w.leaveReason ?? 'Leave')}</td><td>${
            w.site ? esc(w.site) : '<span style="color:#999">—</span>'
          }</td></tr>`
      )
      .join('')}</tbody>
  </table>`;

  const vehicleName = (v: VehicleStatusRow) =>
    `${esc(v.vehicle || '—')}${v.numberPlate ? ` <span style="color:#666">(${esc(v.numberPlate)})</span>` : ''}`;
  const maint = dist.vehiclesMaintenance;
  const idle = dist.vehiclesIdle;
  const tour = dist.vehiclesTour ?? [];
  const vehiclesHtml =
    maint.length + tour.length + idle.length === 0
      ? ''
      : `<h2 class="sub">Vehicles Not Deployed <span>(${maint.length} under maintenance · ${tour.length} on tour · ${idle.length} idle)</span></h2>
  <table class="roster side">
    <thead><tr><th style="width:50px">Sl.No</th><th>Vehicle</th><th>Driver / Operator</th><th style="width:140px">Status</th><th>Remarks</th></tr></thead>
    <tbody>${[...maint, ...tour, ...idle]
      .map(
        (v, i) =>
          `<tr><td>${i + 1}</td><td>${vehicleName(v)}</td><td>${esc(v.driverName)}</td><td class="${v.status === 'MAINTENANCE' ? 'red' : ''}">${
            v.status === 'MAINTENANCE' ? 'Under maintenance' : v.status === 'TOUR' ? 'On tour' : 'Idle'
          }</td><td>${esc(v.remarks)}</td></tr>`
      )
      .join('')}</tbody>
  </table>`;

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
  h2.sub { font-size: 12pt; margin: 22px 0 8px; color: ${brand.colorPrimaryBrown}; border-left: 4px solid ${brand.colorPrimaryGreen}; padding-left: 8px; page-break-after: avoid; }
  h2.sub span { font-weight: normal; color: #666; font-size: 10.5pt; }
  h2.sub.leave { border-left-color: #b03434; }
  table.side tbody tr:nth-child(even) td { background: #fafaf7; }
  table.side tr { page-break-inside: avoid; }
  td.red { color: #c00000; }
  .cell-note { margin-top: 4px; font-size: 8.5pt; color: #333; }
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
        <th>Designation</th>
        ${anyOutOfArea ? '<th>Diet</th>' : ''}
        <th>Driver Name &amp; Vehicle</th>
        <th>Site Location</th>
        <th>Work Description</th>
        <th>Materials &amp; Equipment</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml || `<tr><td colspan="${anyOutOfArea ? 8 : 7}" style="color:#999;">-No workers dispatched yet-</td></tr>`}
    </tbody>
  </table>

  ${vehiclesHtml}
  ${unassignedHtml}
  ${leaveHtml}

  <div class="footer-note">
    <div class="label">Note: Workers on leave (today, on tour or on long leave) are listed in the "Workers on Leave" table.</div>
  </div>
</body>
</html>`;
}
