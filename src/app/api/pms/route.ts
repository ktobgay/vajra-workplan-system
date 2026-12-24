import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import {
  computePmsMatrixAnalysis,
  computeWeightedPmsMetrics,
  getDefaultAssessmentPeriod,
  getDefaultDueDateForPeriod,
  isPeriodOpenForAssessor,
  type PmsTier,
} from '@/lib/pms';
import {
  SUBJECT_KINDS,
  canAssess,
  combineResults,
  isPeriod,
  loadPmsConfig,
  loadPmsSubjects,
  pendingByAssessor,
  periodOr,
  pmsAccessFor,
  type SubjectKind,
} from '@/lib/pmsServer';

async function me() {
  const session = await getServerSession(authOptions);
  const u = session?.user as { id?: string; role?: string; name?: string } | undefined;
  return u?.id ? { id: u.id, role: u.role, name: u.name || 'User' } : null;
}

/**
 * ?access=1 → whether the menu shows PMS, and how many people this assessor
 * still has to mark once they have been reminded.
 * ?period=YYYY-MM → everything the PMS page needs for that month. Assessors
 * only ever get their own marks; everyone's marks go to the managers.
 */
export async function GET(req: Request) {
  const user = await me();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const config = await loadPmsConfig();
  const access = await pmsAccessFor(user, config);
  const sp = new URL(req.url).searchParams;

  if (sp.get('access')) {
    let pendingForMe = 0;
    if (access.isAssessor) {
      const period = getDefaultAssessmentPeriod();
      const reminder = await prisma.pmsReminder.findUnique({ where: { period_assessorId: { period, assessorId: user.id } } });
      if (reminder) {
        const { subjects } = await loadPmsSubjects(config);
        const mine = subjects.filter((s) => s.assessorIds.includes(user.id));
        const done = await prisma.pmsAssessment.findMany({ where: { period, assessorId: user.id }, select: { subjectKind: true, subjectId: true, assessorId: true } });
        pendingForMe = pendingByAssessor(mine, done).get(user.id)?.pending ?? 0;
      }
    }
    return NextResponse.json({ access, pendingForMe });
  }
  if (!access.canView) return NextResponse.json({ error: 'PMS is open to Admin, Director, HR and the assessors named in PMS settings.' }, { status: 403 });

  const period = periodOr(sp.get('period'));
  const [{ subjects, tree }, rows, periodRows, myReminder] = await Promise.all([
    loadPmsSubjects(config),
    prisma.pmsAssessment.findMany({ where: { period }, orderBy: { updatedAt: 'desc' } }),
    prisma.pmsAssessment.findMany({ distinct: ['period'], select: { period: true } }),
    prisma.pmsReminder.findUnique({ where: { period_assessorId: { period, assessorId: user.id } } }),
  ]);

  const mine = subjects.filter((s) => canAssess(user.id, access, s));
  const visible = access.isManager ? subjects : mine;
  const myRows = rows.filter((r) => r.assessorId === user.id);
  const results = access.isManager ? Object.fromEntries(combineResults(subjects, rows)) : {};

  let managerExtras = {};
  if (access.isManager) {
    const [users, reminders, sentToHr] = await Promise.all([
      prisma.user.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, designation: true } }),
      prisma.pmsReminder.findMany({ where: { period } }),
      prisma.pmsHrFollowup.findMany({ where: { period }, select: { subjectKind: true, subjectId: true } }),
    ]);
    const pending = pendingByAssessor(subjects, rows);
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    managerExtras = {
      users,
      tree,
      sentToHr: sentToHr.map((h) => `${h.subjectKind}:${h.subjectId}`),
      assessorStatus: [...pending.entries()]
        .map(([id, p]) => ({ id, name: nameOf.get(id) ?? 'Former user', ...p, reminder: reminders.find((r) => r.assessorId === id) ?? null }))
        .sort((a, b) => b.pending - a.pending || a.name.localeCompare(b.name)),
      assessments: rows,
    };
  }

  const hrFollowups = access.isHr || access.isManager ? await prisma.pmsHrFollowup.findMany({ where: { period }, orderBy: { sentAt: 'desc' } }) : [];
  const currentMonth = getDefaultAssessmentPeriod(new Date(new Date().getFullYear(), new Date().getMonth(), 28));

  return NextResponse.json({
    period,
    defaultPeriod: getDefaultAssessmentPeriod(),
    dueDate: getDefaultDueDateForPeriod(period),
    periodOpen: access.isManager || isPeriodOpenForAssessor(period),
    periods: [...new Set([currentMonth, getDefaultAssessmentPeriod(), period, ...periodRows.map((r) => r.period)])].sort((a, b) => b.localeCompare(a)),
    me: { id: user.id, name: user.name },
    access,
    config,
    subjects: visible.map((s) => ({ ...s, canAssess: canAssess(user.id, access, s) })),
    myAssessments: myRows,
    results,
    hrFollowups,
    myReminder,
    ...managerExtras,
  });
}

/** Save (or change) this assessor's marks for one person and month. */
export async function POST(req: Request) {
  const user = await me();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const config = await loadPmsConfig();
  const access = await pmsAccessFor(user, config);
  if (!access.canView) return NextResponse.json({ error: 'No access to PMS.' }, { status: 403 });

  const body = await req.json().catch(() => null);
  if (!isPeriod(body?.period)) return NextResponse.json({ error: 'Pick a month.' }, { status: 400 });
  const period: string = body.period;
  const kind = body?.subjectKind as SubjectKind;
  if (!SUBJECT_KINDS.includes(kind) || typeof body?.subjectId !== 'string') return NextResponse.json({ error: 'Pick a person.' }, { status: 400 });

  if (!access.isManager && !isPeriodOpenForAssessor(period)) {
    return NextResponse.json({ error: `${period} is closed. Marks for a month can be entered until the 10th of the next month.` }, { status: 403 });
  }
  const { subjects } = await loadPmsSubjects(config);
  const subject = subjects.find((s) => s.kind === kind && s.id === body.subjectId);
  if (!subject) return NextResponse.json({ error: 'This person is not active.' }, { status: 404 });
  if (!canAssess(user.id, access, subject)) {
    return NextResponse.json({ error: subject.kind === 'USER' && subject.id === user.id ? 'You cannot mark yourself.' : 'You are not an assessor for this person’s unit.' }, { status: 403 });
  }

  const tier: PmsTier = body?.tier === 'ABOVE_SUPERVISOR' ? 'ABOVE_SUPERVISOR' : 'BELOW_SUPERVISOR';
  const criteria = tier === 'ABOVE_SUPERVISOR' ? config.aboveCriteria : config.belowCriteria;
  const rawScores = (body?.scores && typeof body.scores === 'object' ? body.scores : {}) as Record<string, unknown>;
  const rawRemarks = (body?.criterionRemarks && typeof body.criterionRemarks === 'object' ? body.criterionRemarks : {}) as Record<string, unknown>;
  const scores: Record<string, number> = {};
  const criterionRemarks: Record<string, string> = {};
  for (const c of criteria) {
    const n = Number(rawScores[c.id]);
    if (!Number.isInteger(n) || n < 1 || n > config.maxRating) return NextResponse.json({ error: `Give a rating for "${c.title}".` }, { status: 400 });
    scores[c.id] = n;
    const remark = typeof rawRemarks[c.id] === 'string' ? (rawRemarks[c.id] as string).trim() : '';
    if (n <= 1 && !remark) return NextResponse.json({ error: `Write a remark for "${c.title}": it is rated ${n}.` }, { status: 400 });
    if (remark) criterionRemarks[c.id] = remark.slice(0, 1000);
  }
  const metrics = computeWeightedPmsMetrics(scores, criteria, config.maxRating);
  const matrix = computePmsMatrixAnalysis(scores, criteria, config.maxRating);
  const data = {
    subjectName: subject.name,
    designation: subject.designation,
    unitId: subject.unitId,
    unitName: subject.unitName,
    tier,
    maxRating: config.maxRating,
    scores,
    criterionRemarks,
    criteria,
    totalScore: metrics.totalScore,
    percentage: metrics.percentage,
    grade: metrics.grade,
    wordRating: metrics.wordRating,
    recommendation: metrics.recommendation,
    matrixCategory: matrix.category,
    lackingAreas: matrix.lackingAreas,
    trainingPlan: matrix.trainingPlan,
    remarks: typeof body?.remarks === 'string' ? body.remarks.trim().slice(0, 2000) : '',
    assessorName: user.name,
  };
  const saved = await prisma.pmsAssessment.upsert({
    where: { period_subjectKind_subjectId_assessorId: { period, subjectKind: kind, subjectId: subject.id, assessorId: user.id } },
    create: { period, subjectKind: kind, subjectId: subject.id, assessorId: user.id, ...data },
    update: data,
  });
  return NextResponse.json({ ok: true, assessment: saved });
}

/** ?id= → remove marks. Managers remove any; assessors their own while the month is open. */
export async function DELETE(req: Request) {
  const user = await me();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const config = await loadPmsConfig();
  const access = await pmsAccessFor(user, config);
  const id = new URL(req.url).searchParams.get('id') || '';
  const row = id ? await prisma.pmsAssessment.findUnique({ where: { id } }) : null;
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const own = row.assessorId === user.id && access.canView && isPeriodOpenForAssessor(row.period);
  if (!access.isManager && !own) return NextResponse.json({ error: 'You cannot remove these marks.' }, { status: 403 });
  await prisma.pmsAssessment.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
