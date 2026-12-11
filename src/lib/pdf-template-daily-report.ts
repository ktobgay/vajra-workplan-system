import { BrandSettings } from '@prisma/client';
import { workerPay } from './otWages';
import { FUEL_ITEMS, LEGACY_FUEL_ITEM, MESS_ITEM, fuelAmount } from './inventoryItems';

type DailyReportForPdf = {
  distributionDate: Date;
  projectName: string;
  workPlan: {
    sods: { user: { name: string; designation: string | null; signatureDataUri?: string | null } }[];
  } | null;
  groups: {
    order: number;
    siteLocation: string;
    remarks: string[];
    workers: { onLeave: boolean; wage: number | null; otNormalWage?: number | null; otOddWage?: number | null; otHours: number | null; share?: number; transferStatus?: string | null; halfDay: boolean; worker: { name: string } }[];
  }[];
};

/** One computed Section B row — headcount + summed daily salary for a PIU
 * role (Director/Engineers/Admin-Finance-CSS-Store/Drivers-Operators from
 * tagged Users, Technicians from Worker.dailyWage). Computed by the caller
 * (the daily-report route) since it needs its own DB queries. */
export type PiuRoleRow = { label: string; count: number; amount: number };

/** One Section C row — freeform, entered by Admin/Director or the
 * Construction & Safety Supervision head (see isConstructionSafetySupervisionHead). */
export type GeneralAdminCostRow = { description: string; amount: number; remarks: string | null };

/** One Section D row — label is fixed (see src/lib/inventoryItems.ts).
 * Mess: Head Count/Amount (Rate = Amount / Head Count). Petrol/Diesel:
 * Litres/Rate (Amount = Litres × Rate). Computed here. */
export type InventoryExpenseRow = { label: string; headCount: number | null; amount: number | null; litres?: number | null; rate?: number | null };

/** One Section E row — freeform, entered by Admin/Director or the Store &
 * Procurement Section head. Net amount = Amount - Material Returned. */
export type CapitalExpenditureMaterialRow = {
  location: string;
  amount: number;
  materialReturned: number;
  remarks: string | null;
};

/** One Section F row — freeform, entered by Admin/Director or the
 * Mechanical unit head. Amount = KM/HR * Rate, computed here. */
export type VehicleExpenditureRow = { label: string; kmHr: number | null; rate: number | null; work: string | null };

function esc(s: string | null | undefined) {
  if (!s) return '';
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function fmtDate(d: Date) {
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

function money(n: number) {
  return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function moneyOrBlank(n: number | null | undefined) {
  return n == null ? '' : money(n);
}

/** Sections D–F have no live data source yet, but their row *labels*
 * (recurring locations, the company's fixed fleet) are the same every day —
 * only the numbers change. Pre-fill the label column and leave the rest
 * blank for manual entry. */
function labeledRows(labels: string[], totalCols: number, labelCol = 1) {
  return labels
    .map((label, i) => {
      const cells = Array.from({ length: totalCols }).map((_, c) => {
        if (c === 0) return `<td>${i + 1}</td>`;
        if (c === labelCol) return `<td>${esc(label)}</td>`;
        return `<td>&nbsp;</td>`;
      });
      return `<tr>${cells.join('')}</tr>`;
    })
    .join('');
}

export { INVENTORY_ITEMS } from './inventoryItems';

export function buildDailyWorkReportHtml(
  dist: DailyReportForPdf,
  brand: BrandSettings,
  logoDataUri: string | null,
  piuRows: PiuRoleRow[],
  missingPiuSalaryNames: string[] = [],
  generalAdminCostRows: GeneralAdminCostRow[] = [],
  inventoryRows: InventoryExpenseRow[] = [],
  capitalMaterialRows: CapitalExpenditureMaterialRow[] = [],
  vehicleRows: VehicleExpenditureRow[] = []
) {
  const missingWageNames = new Set<string>();

  // One row per Area of Workplace: groups of different units working at the
  // same place (e.g. two heads' "Site Development") are clubbed together —
  // workers and amounts added up, work descriptions merged.
  type AreaRow = { site: string; workers: number; amount: number; remarks: string[] };
  const areas = new Map<string, AreaRow>();
  for (const g of [...dist.groups].sort((a, b) => a.order - b.order)) {
    const working = g.workers.filter((w) => !w.onLeave);
    const amount = working.reduce((sum, w) => {
      const pay = workerPay(w);
      if (pay == null) {
        missingWageNames.add(w.worker.name);
        return sum;
      }
      return sum + pay;
    }, 0);
    const key = (g.siteLocation || '').trim().toLowerCase();
    const area = areas.get(key) ?? { site: g.siteLocation, workers: 0, amount: 0, remarks: [] };
    area.workers += working.length;
    area.amount += amount;
    for (const r of g.remarks) if (!area.remarks.some((x) => x.trim().toLowerCase() === r.trim().toLowerCase())) area.remarks.push(r);
    areas.set(key, area);
  }
  const sectionARows = [...areas.values()].map((a, i) => {
    const description =
      a.remarks.length === 0 ? '' : a.remarks.length === 1 ? esc(a.remarks[0]) : `<ul>${a.remarks.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`;
    return {
      html: `<tr>
        <td>${i + 1}</td>
        <td>${esc(a.site)}</td>
        <td style="text-align:center;">${a.workers}</td>
        <td style="text-align:right;">${money(a.amount)}</td>
        <td>${description}</td>
      </tr>`,
      amount: a.amount,
    };
  });

  const sectionATotal = sectionARows.reduce((sum, r) => sum + r.amount, 0);
  const sectionBTotal = piuRows.reduce((sum, r) => sum + r.amount, 0);
  const sectionCTotal = generalAdminCostRows.reduce((sum, r) => sum + r.amount, 0);

  const inventoryByLabel = new Map(inventoryRows.map((r) => [r.label, r]));
  const mess = inventoryByLabel.get(MESS_ITEM);
  const messRow = {
    headCount: mess?.headCount ?? null,
    amount: mess?.amount ?? null,
    rate: mess?.headCount && mess.amount != null ? mess.amount / mess.headCount : null,
  };
  const fuelRows: { name: string; litres: number | null; rate: number | null; amount: number | null }[] = FUEL_ITEMS.map((f) => {
    const r = inventoryByLabel.get(f.label);
    return { name: f.name, litres: r?.litres ?? null, rate: r?.rate ?? null, amount: fuelAmount(r?.litres, r?.rate) };
  });
  // The single "Fuel" row from before Petrol/Diesel were split — kept if it has an amount.
  const legacyFuelAmount = inventoryByLabel.get(LEGACY_FUEL_ITEM)?.amount ?? null;
  if (legacyFuelAmount != null) fuelRows.push({ name: 'Fuel', litres: null, rate: null, amount: legacyFuelAmount });
  const fuelTotal = fuelRows.reduce((sum, r) => sum + (r.amount ?? 0), 0);
  const sectionDTotal = (messRow.amount ?? 0) + fuelTotal;

  const sectionEComputed = capitalMaterialRows.map((r) => ({ ...r, netAmount: r.amount - r.materialReturned }));
  const sectionETotal = sectionEComputed.reduce((sum, r) => sum + r.netAmount, 0);

  const sectionFComputed = vehicleRows.map((r) => ({
    ...r,
    amount: r.kmHr != null && r.rate != null ? r.kmHr * r.rate : null,
  }));
  const sectionFTotal = sectionFComputed.reduce((sum, r) => sum + (r.amount ?? 0), 0);

  const grandTotal = sectionATotal + sectionBTotal + sectionCTotal + sectionDTotal + sectionETotal + sectionFTotal;

  const sodLabel = dist.workPlan?.sods.length
    ? dist.workPlan.sods.map(
        (s) =>
          `${esc(s.user.name)}${s.user.designation ? ', ' + esc(s.user.designation) : ''}${s.user.signatureDataUri ? `<div class="signature"><img src="${s.user.signatureDataUri}" /></div>` : ''}`
      )
    : [];

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body {
    font-family: 'EB Garamond', Garamond, 'Times New Roman', Georgia, serif;
    color: #1a1a1a;
    font-size: 10pt;
    line-height: 1.35;
  }
  .header {
    display: flex;
    align-items: center;
    gap: 14px;
    border-bottom: 3px solid ${brand.colorPrimaryGreen};
    padding-bottom: 8px;
    margin-bottom: 10px;
  }
  .header img { width: 40px; height: 40px; object-fit: contain; }
  .header .lines { font-size: 10.5pt; color: ${brand.colorPrimaryBrown}; }
  .header .lines .company { font-size: 13pt; font-weight: bold; }
  h2.section {
    font-size: 11pt;
    background: ${brand.colorSecondary1};
    color: #fff;
    padding: 4px 8px;
    margin: 16px 0 6px 0;
  }
  .section-meta { font-size: 9pt; color: #555; float: right; margin-top: -22px; }
  table.rep { width: 100%; border-collapse: collapse; font-size: 9.5pt; margin-bottom: 2px; }
  table.rep th, table.rep td { border: 1px solid #444; padding: 4px 6px; text-align: left; vertical-align: top; }
  table.rep th { background: ${brand.colorSecondary4}; text-align: center; }
  table.rep ul { margin: 0; padding-left: 14px; }
  tr.total td { font-weight: bold; background: #f4f1ec; }
  .footnote { font-size: 8.5pt; color: #b03434; margin: 4px 0 0 0; }
  .prepared { margin-top: 24px; display: flex; gap: 40px; font-size: 10pt; align-items: flex-end; }
  .signature { margin-top: 4px; }
  .signature img { height: 42px; max-width: 140px; object-fit: contain; }
</style>
</head>
<body>
  <div class="header">
    ${logoDataUri ? `<img src="${logoDataUri}" />` : ''}
    <div class="lines">
      <div class="company">${esc(brand.companyName)}</div>
      <div>${esc(brand.dailyReportSiteLabel)}</div>
      <div>VIPL_${esc(dist.projectName)}_FRM_DailyWorkReport</div>
      <div>Date: ${fmtDate(dist.distributionDate)}</div>
    </div>
  </div>

  <h2 class="section">A. HR Expenditure</h2>
  <table class="rep">
    <thead>
      <tr><th>Sl.no</th><th>Area of Workplace</th><th>No. of Workers</th><th>Amount</th><th>Description of work</th></tr>
    </thead>
    <tbody>
      ${sectionARows.map((r) => r.html).join('') || '<tr><td colspan="5" style="color:#999;">-No groups for this day-</td></tr>'}
      <tr class="total"><td colspan="3">Total Amount</td><td style="text-align:right;">${money(sectionATotal)}</td><td>A</td></tr>
    </tbody>
  </table>
  ${missingWageNames.size > 0 ? `<div class="footnote">* Daily wage not set for: ${[...missingWageNames].map(esc).join(', ')} — counted as 0 above. Set it under Master Data → Workers.</div>` : ''}

  <h2 class="section">B. PIU Expenditure</h2>
  <table class="rep">
    <thead>
      <tr><th>Sl. No</th><th>Name of the Roles</th><th>No.</th><th>Salary Per day</th><th>Remarks/Description</th></tr>
    </thead>
    <tbody>
      ${piuRows
        .map(
          (r, i) => `<tr>
        <td>${i + 1}</td>
        <td>${esc(r.label)}</td>
        <td style="text-align:center;">${r.count}</td>
        <td style="text-align:right;">${money(r.amount)}</td>
        <td></td>
      </tr>`
        )
        .join('')}
      <tr class="total"><td colspan="3">Total Amount</td><td style="text-align:right;">${money(sectionBTotal)}</td><td>B</td></tr>
    </tbody>
  </table>
  ${missingPiuSalaryNames.length > 0 ? `<div class="footnote">* Salary per day not set for: ${missingPiuSalaryNames.map(esc).join(', ')} — counted as 0 above. Set it under Users (for staff) or Master Data → Workers (for technicians).</div>` : ''}

  <h2 class="section">C. General &amp; Administrative Costs</h2>
  <table class="rep">
    <thead>
      <tr><th>Sl.no</th><th>Description</th><th>Amount</th><th>Remarks</th></tr>
    </thead>
    <tbody>
      ${
        generalAdminCostRows.length > 0
          ? generalAdminCostRows
              .map(
                (r, i) => `<tr>
        <td>${i + 1}</td>
        <td>${esc(r.description)}</td>
        <td style="text-align:right;">${money(r.amount)}</td>
        <td>${esc(r.remarks)}</td>
      </tr>`
              )
              .join('')
          : '<tr><td colspan="4" style="color:#999;">-None entered for this day-</td></tr>'
      }
      <tr class="total"><td colspan="2">Total Amount</td><td style="text-align:right;">${money(sectionCTotal)}</td><td>C</td></tr>
    </tbody>
  </table>

  <h2 class="section">D. Inventory Expense</h2>
  <div class="footnote" style="color:#555;">Mess: Rate = Amount ÷ Head Count. Fuel: Amount = Litres × Rate.</div>
  <table class="rep">
    <thead>
      <tr><th>Sl.no</th><th>Description</th><th>Head Count</th><th>Amount</th><th>Rate</th><th>Remarks</th></tr>
    </thead>
    <tbody>
      <tr>
        <td>1</td>
        <td>${esc(MESS_ITEM)}</td>
        <td style="text-align:center;">${messRow.headCount ?? ''}</td>
        <td style="text-align:right;">${moneyOrBlank(messRow.amount)}</td>
        <td style="text-align:right;">${moneyOrBlank(messRow.rate)}</td>
        <td></td>
      </tr>
    </tbody>
  </table>
  <table class="rep" style="margin-top:6px;">
    <thead>
      <tr><th>Sl.no</th><th>Fuel</th><th>Litres</th><th>Rate</th><th>Amount</th><th>Remarks</th></tr>
    </thead>
    <tbody>
      ${fuelRows
        .map(
          (r, i) => `<tr>
        <td>${i + 2}</td>
        <td>${esc(r.name)}</td>
        <td style="text-align:center;">${r.litres ?? ''}</td>
        <td style="text-align:right;">${moneyOrBlank(r.rate)}</td>
        <td style="text-align:right;">${moneyOrBlank(r.amount)}</td>
        <td></td>
      </tr>`
        )
        .join('')}
      <tr class="total"><td colspan="4">Total Amount (Mess + Fuel)</td><td style="text-align:right;">${money(sectionDTotal)}</td><td>D</td></tr>
    </tbody>
  </table>

  <h2 class="section">E. Capital Expenditure - Material</h2>
  <table class="rep">
    <thead>
      <tr><th>Sl.no</th><th>Location</th><th>Amount</th><th>Material Returned</th><th>Net amount</th><th>Remarks</th></tr>
    </thead>
    <tbody>
      ${
        sectionEComputed.length > 0
          ? sectionEComputed
              .map(
                (r, i) => `<tr>
        <td>${i + 1}</td>
        <td>${esc(r.location)}</td>
        <td style="text-align:right;">${money(r.amount)}</td>
        <td style="text-align:right;">${money(r.materialReturned)}</td>
        <td style="text-align:right;">${money(r.netAmount)}</td>
        <td>${esc(r.remarks)}</td>
      </tr>`
              )
              .join('')
          : '<tr><td colspan="6" style="color:#999;">-None entered for this day-</td></tr>'
      }
      <tr class="total"><td colspan="4">Total Amount</td><td style="text-align:right;">${money(sectionETotal)}</td><td>E</td></tr>
    </tbody>
  </table>

  <h2 class="section">F. Capital Expenditure - Vehicle/Machinery Engaged</h2>
  <table class="rep">
    <thead>
      <tr><th>Sl. no</th><th>Machinery/ Vehicle</th><th>KM/HR</th><th>Rate</th><th>Amount</th><th>Work</th></tr>
    </thead>
    <tbody>
      ${
        sectionFComputed.length > 0
          ? sectionFComputed
              .map(
                (r, i) => `<tr>
        <td>${i + 1}</td>
        <td>${esc(r.label)}</td>
        <td style="text-align:right;">${moneyOrBlank(r.kmHr)}</td>
        <td style="text-align:right;">${moneyOrBlank(r.rate)}</td>
        <td style="text-align:right;">${moneyOrBlank(r.amount)}</td>
        <td>${esc(r.work)}</td>
      </tr>`
              )
              .join('')
          : '<tr><td colspan="6" style="color:#999;">-None entered for this day-</td></tr>'
      }
      <tr class="total"><td colspan="4">Total Amount</td><td style="text-align:right;">${money(sectionFTotal)}</td><td>F</td></tr>
    </tbody>
  </table>

  <h2 class="section" style="background:${brand.colorPrimaryGreen};">Total Expenditure of the Day</h2>
  <table class="rep"><tbody><tr class="total"><td>Total</td><td style="text-align:right;">Nu.${money(grandTotal)}</td></tr></tbody></table>

  <div class="prepared">
    <div>Prepared by:</div>
    ${sodLabel.length > 0 ? sodLabel.map((s) => `<div>${s}</div>`).join('') : '<div>_______________________</div>'}
  </div>
</body>
</html>`;
}
