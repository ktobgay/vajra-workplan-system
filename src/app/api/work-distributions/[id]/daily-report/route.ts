import { NextResponse } from 'next/server';
import { workDescriptionWithPurposes } from '@/lib/requisitionPurpose';
import { backfillMissingWages } from '@/lib/backfillWages';
import { getServerSession } from 'next-auth';
import fs from 'fs';
import path from 'path';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { siteLogoTone } from '@/lib/sites';
import { buildDailyWorkReportHtml } from '@/lib/pdf-template-daily-report';
import { launchPdfBrowser } from '@/lib/pdfBrowser';
import { driverAsPayRow, plannedDriversByGroup } from '@/lib/plannedDrivers';

// Section B row order matches the original template's fixed layout.
// Director/Engineers/Admin-Finance-CSS-Store are User-only (office/PIU
// staff). Technicians are Workers tagged category: TECHNICIAN directly
// (Master Data → Workers — regularized status, independent of designation/
// trade, since the same trade can have both Technician and MSW workers).
// Drivers/Operators are the Driver & Vehicle master list (their own
// dailyWage, not Worker's) plus a User tagged PiuRole.DRIVER_OPERATOR, for
// the rare case of a non-driver-list driver/operator on the PIU payroll.
const USER_ONLY_ROLES: { userRole: string; label: string }[] = [
  { userRole: 'DIRECTOR', label: 'Director' },
  { userRole: 'ENGINEER', label: 'Engineers' },
  { userRole: 'ADMIN_FINANCE_CSS_STORE', label: 'Admin/Finance CSS &Store' },
];

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // Blank pay rates on roster rows are taken from Master Data.
  await backfillMissingWages();

  const dist = await prisma.workDistribution.findUnique({
    where: { id: params.id },
    include: {
      workPlan: { include: { sods: { include: { user: true } } } },
      groups: {
        orderBy: { order: 'asc' },
        include: {
          orgNode: { select: { name: true } },
          workers: {
            where: {
              onLeave: false,
              AND: [
                { OR: [{ share: { gt: 0 } }, { otHours: { gt: 0 } }] }, // an OT-only line at another site still costs
                { OR: [{ transferStatus: null }, { transferStatus: 'ACCEPTED' }] },
              ],
            },
            include: { worker: true },
          },
          sourceEntry: {
            select: {
              topic: true,
              linkedTopic: { select: { name: true } },
              discussionPoints: true,
              manpowerLines: true,
              orgNode: { select: { name: true } },
              // Manpower requisitions' "For" — used as the work description
              // when the Work Plan's own Work Description was left blank.
              manpowerRequisitions: { where: { driverVehicleId: null }, orderBy: { order: 'asc' }, select: { purpose: true } },
            },
          },
        },
      },
      generalAdminCosts: { orderBy: { order: 'asc' } },
      inventoryExpenseEntries: true,
      capitalExpenditureMaterials: { orderBy: { order: 'asc' } },
    },
  });
  if (!dist) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Inline each SOD's uploaded signature (if any) as a data URI so headless
  // Chromium doesn't need a network hop — same reasoning as the logo below.
  if (dist.workPlan) {
    dist.workPlan = {
      ...dist.workPlan,
      sods: dist.workPlan.sods.map((s) => {
        let signatureDataUri: string | null = null;
        if (s.user.signatureUrl) {
          try {
            const relPath = s.user.signatureUrl.split('?')[0];
            const sigPath = path.join(process.cwd(), 'public', relPath);
            if (fs.existsSync(sigPath)) {
              const ext = path.extname(sigPath).slice(1);
              const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
              signatureDataUri = `data:${mime};base64,${fs.readFileSync(sigPath).toString('base64')}`;
            }
          } catch {
            // Signature file missing/unreadable — render without it.
          }
        }
        return { ...s, user: { ...s.user, signatureDataUri } };
      }),
    } as any;
  }

  // Drivers named as labour in a group also print in that group with their
  // day-end hours/OT; the PIU section still lists every role in full.
  const plannedDrivers = await plannedDriversByGroup(dist.groups as any);

  // Site location & remarks always reflect the current Agenda 2 entry.
  dist.groups = dist.groups.map((g) => {
    const liveTopic = g.sourceEntry ? g.sourceEntry.linkedTopic?.name ?? g.sourceEntry.topic ?? '' : null;
    return {
      ...g,
      siteLocation: g.sourceEntry ? liveTopic || '' : g.siteLocation,
      remarks: g.sourceEntry
        ? workDescriptionWithPurposes(g.sourceEntry.discussionPoints, g.sourceEntry.manpowerRequisitions.map((r) => r.purpose))
        : g.remarks,
      workers: [...g.workers, ...(plannedDrivers.get(g.id) ?? []).map(driverAsPayRow)],
    };
  }) as any;

  const brand =
    (await prisma.brandSettings.findUnique({ where: { id: 1 } })) ||
    (await prisma.brandSettings.create({ data: {} }));

  let logoDataUri: string | null = null;
  try {
    const logoPath = path.join(process.cwd(), 'public', 'branding', `logo-${siteLogoTone(currentSite())}.png`);
    if (fs.existsSync(logoPath)) {
      const buf = fs.readFileSync(logoPath);
      logoDataUri = `data:image/png;base64,${buf.toString('base64')}`;
    }
  } catch {
    // No logo uploaded yet — PDF renders without one.
  }

  // Section B (PIU Expenditure).
  const piuUsers = await prisma.user.findMany({ where: { active: true, piuRole: { not: null } } });
  const technicianWorkers = await prisma.worker.findMany({ where: { active: true, category: 'TECHNICIAN' } });
  // Every active PIU role, regardless of attendance or Work Plan/Distribution involvement.
  const driverOperatorList = await prisma.driverVehicle.findMany({ where: { active: true } });
  const driverOperatorUsers = piuUsers.filter((u) => u.piuRole === 'DRIVER_OPERATOR');

  const missingPiuSalaryNames: string[] = [];
  const sumWorkerWages = (workers: { name: string; dailyWage: number | null }[]) =>
    workers.reduce((sum, w) => {
      if (w.dailyWage == null) {
        missingPiuSalaryNames.push(w.name);
        return sum;
      }
      return sum + w.dailyWage;
    }, 0);
  const sumUserSalaries = (users: { name: string; salaryPerDay: number | null }[]) =>
    users.reduce((sum, u) => {
      if (u.salaryPerDay == null) {
        missingPiuSalaryNames.push(u.name);
        return sum;
      }
      return sum + u.salaryPerDay;
    }, 0);

  // Admin-defined PIU roles (Users page) — each prints as its own row after
  // the fixed ones, headcount × salary/day of active users tagged with it.
  const customRoles = await prisma.customPiuRole.findMany({
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    include: { users: { where: { active: true }, select: { name: true, salaryPerDay: true } } },
  });

  const piuRows = [
    ...USER_ONLY_ROLES.map(({ userRole, label }) => {
      const matching = piuUsers.filter((u) => u.piuRole === userRole);
      return { label, count: matching.length, amount: sumUserSalaries(matching) };
    }),
    { label: 'Technicians', count: technicianWorkers.length, amount: sumWorkerWages(technicianWorkers) },
    {
      label: 'Drivers/Operators',
      count: driverOperatorList.length + driverOperatorUsers.length,
      amount: sumWorkerWages(driverOperatorList.map((d) => ({ name: d.driverName, dailyWage: d.dailyWage }))) + sumUserSalaries(driverOperatorUsers),
    },
    ...customRoles.map((r) => ({ label: r.label, count: r.users.length, amount: sumUserSalaries(r.users) })),
  ];

  const generalAdminCostRows = dist.generalAdminCosts.map((c) => ({
    description: c.description,
    amount: c.amount,
    remarks: c.remarks,
  }));
  const inventoryRows = dist.inventoryExpenseEntries.map((e) => ({
    label: e.itemLabel,
    headCount: e.headCount,
    amount: e.amount,
    litres: e.litres,
    rate: e.rate,
  }));
  const capitalMaterialRows = dist.capitalExpenditureMaterials.map((c) => ({
    location: c.location,
    amount: c.amount,
    materialReturned: c.materialReturned,
    remarks: c.remarks,
  }));
  // Section F (Capital Expenditure - Vehicle/Machinery) — sourced live from
  // Vehicle Engagement records sharing this report's date, same "live-derive
  // from the day" pattern as Section A, rather than a manual per-roster entry.
  const vehicleEngagementRecords = await prisma.vehicleEngagementRecord.findMany({
    where: { date: dist.distributionDate },
    include: { driverVehicle: { select: { driverName: true, vehicle: true } } },
  });
  const vehicleRows = vehicleEngagementRecords.map((v) => ({
    label: `${v.driverVehicle.driverName}${v.driverVehicle.vehicle ? ` (${v.driverVehicle.vehicle})` : ''}`,
    kmHr: v.kmHr,
    rate: v.rate,
    work: v.workExecuted,
  }));

  const html = buildDailyWorkReportHtml(
    dist as any,
    brand,
    logoDataUri,
    piuRows,
    missingPiuSalaryNames,
    generalAdminCostRows,
    inventoryRows,
    capitalMaterialRows,
    vehicleRows
  );

  const browser = await launchPdfBrowser();
  try {
    const page = await browser.newPage();
    // See work-plans/[id]/pdf/route.ts for why domcontentloaded, not
    // networkidle0 — SOD signatures are inlined as data URIs too, so this
    // page has no real network dependency either.
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    const pdfBuffer = await page.pdf({ format: 'A4', printBackground: true });

    return new NextResponse(pdfBuffer as any, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${new URL(req.url).searchParams.get('inline') ? 'inline' : 'attachment'}; filename="Daily-Work-Report-${params.id}.pdf"`,
      },
    });
  } finally {
    await browser.close();
  }
}
