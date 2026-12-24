import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import ExcelJS from 'exceljs';
import { authOptions } from '@/lib/auth';
import { prisma, currentSite } from '@/lib/prisma';
import { formatTierLabel, type PmsCriterion } from '@/lib/pms';
import { combineResults, loadPmsConfig, loadPmsSubjects, periodOr, pmsAccessFor } from '@/lib/pmsServer';

const KIND_LABEL: Record<string, string> = { USER: 'Staff', WORKER: 'Worker', DRIVER: 'Driver' };
const STATUS_LABEL: Record<string, string> = { COMPLETED: 'Complete', PARTIAL: 'Part done', PENDING: 'Not marked' };

/**
 * ?period=YYYY-MM → Excel with one line per person (averaged, assessors not
 * named) and a sheet of each assessment's criterion ratings.
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  const u = session?.user as { id?: string; role?: string } | undefined;
  if (!u?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const config = await loadPmsConfig();
  const access = await pmsAccessFor({ id: u.id, role: u.role }, config);
  if (!access.isManager) return NextResponse.json({ error: 'Only Admin and Director can export PMS results.' }, { status: 403 });

  const period = periodOr(new URL(req.url).searchParams.get('period'));
  const [{ subjects }, rows] = await Promise.all([loadPmsSubjects(config), prisma.pmsAssessment.findMany({ where: { period }, orderBy: { subjectName: 'asc' } })]);
  const results = combineResults(subjects, rows);

  const wb = new ExcelJS.Workbook();
  const head = (ws: ExcelJS.Worksheet) => {
    const r = ws.getRow(1);
    r.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3A5F' } };
    r.alignment = { vertical: 'middle', wrapText: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  };

  const sum = wb.addWorksheet('Summary');
  sum.columns = [
    { header: 'Name', width: 26 },
    { header: 'Type', width: 9 },
    { header: 'Designation', width: 20 },
    { header: 'Unit', width: 28 },
    { header: 'Marked', width: 10 },
    { header: 'Status', width: 12 },
    { header: 'Average %', width: 11 },
    { header: 'Grade', width: 20 },
    { header: 'Matrix', width: 30 },
    { header: 'Areas to improve', width: 40 },
    { header: 'Training plan', width: 48 },
    { header: 'Next action', width: 48 },
  ];
  head(sum);
  const sorted = [...subjects].sort((a, b) => a.unitName.localeCompare(b.unitName) || a.name.localeCompare(b.name));
  for (const s of sorted) {
    const r = results.get(s.key)!;
    const row = sum.addRow([
      s.name,
      KIND_LABEL[s.kind],
      s.designation,
      s.unitName,
      `${r.count}/${r.needed}`,
      STATUS_LABEL[r.status],
      r.avgPercentage,
      r.grade ?? '',
      r.matrixCategory ?? '',
      r.lackingAreas.join('\n'),
      r.trainingPlan.join('\n'),
      r.actionNext,
    ]);
    row.alignment = { vertical: 'top', wrapText: true };
  }

  const det = wb.addWorksheet('Ratings');
  const allCriteria = new Map<string, string>();
  for (const r of rows) for (const c of (r.criteria as PmsCriterion[]) ?? []) if (!allCriteria.has(c.id)) allCriteria.set(c.id, c.title);
  det.columns = [
    { header: 'Name', width: 26 },
    { header: 'Unit', width: 26 },
    { header: 'Level', width: 30 },
    ...[...allCriteria.values()].map((t) => ({ header: t, width: 14 })),
    { header: 'Score', width: 9 },
    { header: '%', width: 8 },
    { header: 'Grade', width: 20 },
    { header: 'Remarks', width: 40 },
  ];
  head(det);
  for (const r of rows) {
    const scores = (r.scores as Record<string, number>) ?? {};
    const row = det.addRow([
      r.subjectName,
      r.unitName,
      formatTierLabel(r.tier),
      ...[...allCriteria.keys()].map((id) => (id in scores ? `${scores[id]}/${r.maxRating}` : '')),
      `${r.totalScore}/${r.maxRating}`,
      r.percentage,
      r.grade,
      r.remarks,
    ]);
    row.alignment = { vertical: 'top', wrapText: true };
  }

  const buf = await wb.xlsx.writeBuffer();
  const prefix = currentSite() === 'vcsc1' ? 'VBPL' : 'VIPL';
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${prefix}_PMS_${period}.xlsx"`,
    },
  });
}
