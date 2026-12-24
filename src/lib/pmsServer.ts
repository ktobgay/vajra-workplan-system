import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';
import { loadUnits } from '@/lib/personUnit';
import { headOf, MR_PREPARER_NODE } from '@/lib/musterRoll';
import {
  computePmsMatrixAnalysis,
  computePmsGrade,
  getDefaultAssessmentPeriod,
  inferDefaultTier,
  normalizePmsConfig,
  type PmsConfig,
  type PmsCriterion,
  type PmsTier,
} from '@/lib/pms';

export type SubjectKind = 'USER' | 'WORKER' | 'DRIVER';
export const SUBJECT_KINDS: SubjectKind[] = ['USER', 'WORKER', 'DRIVER'];

export type PmsSubject = {
  key: string; // `${kind}:${id}`
  kind: SubjectKind;
  id: string;
  name: string;
  designation: string;
  unitId: string;
  unitName: string;
  defaultTier: PmsTier;
  /** Assessors of their unit and the units above it (never themselves). */
  assessorIds: string[];
};

export type PmsAccess = {
  canView: boolean;
  /** Set criteria and assessors, see everyone's marks, send people to HR, remind assessors, export. */
  isManager: boolean;
  /** Work the HR follow-up list. */
  isHr: boolean;
  /** Listed as an assessor for at least one unit. */
  isAssessor: boolean;
};

const NO_ACCESS: PmsAccess = { canView: false, isManager: false, isHr: false, isAssessor: false };

export async function loadPmsConfig(): Promise<PmsConfig> {
  const row = await prisma.pmsSetting.findUnique({ where: { id: 'main' } });
  return normalizePmsConfig(row?.value);
}

export async function pmsAccessFor(user: { id: string; role?: string }, config: PmsConfig): Promise<PmsAccess> {
  const boss = isAdminOrDirectorRole(user.role);
  const isAssessor = Object.values(config.unitAssessors).some((ids) => ids.includes(user.id));
  const isManager = await can(user, 'pmsManage', boss);
  const isHr = await can(user, 'pmsHr', async () => boss || (await headOf(MR_PREPARER_NODE)) === user.id);
  const canView = await can(user, 'pms', isManager || isHr || isAssessor);
  return canView ? { canView, isManager, isHr, isAssessor } : NO_ACCESS;
}

/** Everyone who can be assessed, with their unit and assessors. */
export async function loadPmsSubjects(config: PmsConfig): Promise<{ subjects: PmsSubject[]; tree: { id: string; name: string; depth: number }[] }> {
  const [units, users, workers, drivers] = await Promise.all([
    loadUnits(),
    prisma.user.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, designation: true, systemRole: true } }),
    prisma.worker.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, designation: true, orgNodeId: true } }),
    prisma.driverVehicle.findMany({ where: { active: true }, orderBy: { driverName: 'asc' }, select: { id: true, driverName: true, orgNodeId: true } }),
  ]);
  const tree = units.tree();
  const nameOf = new Map(tree.map((n) => [n.id, n.name]));

  const make = (kind: SubjectKind, id: string, name: string, designation: string, unitIds: string[], tier: PmsTier): PmsSubject => {
    const assessors = new Set<string>();
    for (const u of units.withAncestors(unitIds)) for (const a of config.unitAssessors[u] ?? []) if (!(kind === 'USER' && a === id)) assessors.add(a);
    const unitId = unitIds[0] ?? '';
    return {
      key: `${kind}:${id}`,
      kind,
      id,
      name,
      designation,
      unitId,
      unitName: unitIds.map((u) => nameOf.get(u)).filter(Boolean).join(', ') || 'No unit',
      defaultTier: tier,
      assessorIds: [...assessors],
    };
  };

  const subjects: PmsSubject[] = [
    ...users.map((u) =>
      make('USER', u.id, u.name, u.designation || '', units.unitIds({ kind: 'USER', id: u.id }), inferDefaultTier('USER', u.designation || '', u.systemRole))
    ),
    ...workers.map((w) =>
      make('WORKER', w.id, w.name, w.designation, units.unitIds({ kind: 'WORKER', designation: w.designation, orgNodeId: w.orgNodeId }), inferDefaultTier('WORKER', w.designation))
    ),
    ...drivers.map((d) => make('DRIVER', d.id, d.driverName, 'Driver', units.unitIds({ kind: 'DRIVER', orgNodeId: d.orgNodeId }), 'BELOW_SUPERVISOR')),
  ];
  return { subjects, tree };
}

export function canAssess(userId: string, access: PmsAccess, s: PmsSubject): boolean {
  if (s.kind === 'USER' && s.id === userId) return false; // nobody marks themselves
  return access.isManager || s.assessorIds.includes(userId);
}

export const isPeriod = (p: unknown): p is string => typeof p === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
export const periodOr = (p: unknown) => (isPeriod(p) ? p : getDefaultAssessmentPeriod());

type AssessmentRow = {
  subjectKind: string;
  subjectId: string;
  tier: string;
  maxRating: number;
  scores: unknown;
  criteria: unknown;
  percentage: number;
  totalScore: number;
  assessorId: string;
  assessorName: string;
  updatedAt: Date;
};

export type PmsResult = {
  key: string;
  count: number;
  needed: number;
  status: 'COMPLETED' | 'PARTIAL' | 'PENDING';
  avgPercentage: number | null;
  avgScore: number | null;
  maxRating: number | null;
  grade: string | null;
  matrixCategory: string | null;
  badgeColor: string | null;
  summary: string;
  strongAreas: string[];
  lackingAreas: string[];
  trainingPlan: string[];
  actionNext: string;
  assessors: string[];
};

/**
 * One line per person for the month: the average of their assessors' marks,
 * and the matrix placement worked out from the averaged criterion ratings.
 */
export function combineResults(subjects: PmsSubject[], rows: AssessmentRow[]): Map<string, PmsResult> {
  const bySubject = new Map<string, AssessmentRow[]>();
  for (const r of rows) {
    const k = `${r.subjectKind}:${r.subjectId}`;
    bySubject.set(k, [...(bySubject.get(k) ?? []), r]);
  }
  const out = new Map<string, PmsResult>();
  const keys = new Set([...subjects.map((s) => s.key), ...bySubject.keys()]);
  for (const key of keys) {
    const list = (bySubject.get(key) ?? []).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    const subject = subjects.find((s) => s.key === key);
    const needed = Math.max(1, subject?.assessorIds.length ?? 0, list.length);
    const base: PmsResult = {
      key,
      count: list.length,
      needed,
      status: list.length === 0 ? 'PENDING' : list.length >= needed ? 'COMPLETED' : 'PARTIAL',
      avgPercentage: null,
      avgScore: null,
      maxRating: null,
      grade: null,
      matrixCategory: null,
      badgeColor: null,
      summary: '',
      strongAreas: [],
      lackingAreas: [],
      trainingPlan: [],
      actionNext: '',
      assessors: list.map((r) => r.assessorName),
    };
    if (list.length === 0) {
      out.set(key, base);
      continue;
    }
    // The latest tier and scale decide; marks on another tier or scale are left out of the matrix.
    const latest = list[0];
    const same = list.filter((r) => r.tier === latest.tier && r.maxRating === latest.maxRating);
    const criteria = (Array.isArray(latest.criteria) ? latest.criteria : []) as PmsCriterion[];
    const avgScores: Record<string, number> = {};
    for (const c of criteria) {
      const vals = same.map((r) => Number((r.scores as Record<string, number>)?.[c.id])).filter((n) => Number.isFinite(n));
      if (vals.length) avgScores[c.id] = Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
    }
    const matrix = computePmsMatrixAnalysis(avgScores, criteria, latest.maxRating);
    const avgPct = Number((list.reduce((a, r) => a + r.percentage, 0) / list.length).toFixed(1));
    out.set(key, {
      ...base,
      avgPercentage: avgPct,
      avgScore: Number((same.reduce((a, r) => a + r.totalScore, 0) / same.length).toFixed(2)),
      maxRating: latest.maxRating,
      grade: computePmsGrade(avgPct),
      matrixCategory: matrix.category,
      badgeColor: matrix.badgeColor,
      summary: matrix.summary,
      strongAreas: matrix.strongAreas,
      lackingAreas: matrix.lackingAreas,
      trainingPlan: matrix.trainingPlan,
      actionNext: matrix.actionNext,
    });
  }
  return out;
}

/** How many people each assessor still has to mark this month. */
export function pendingByAssessor(subjects: PmsSubject[], done: { subjectKind: string; subjectId: string; assessorId: string }[]) {
  const doneSet = new Set(done.map((d) => `${d.subjectKind}:${d.subjectId}:${d.assessorId}`));
  const out = new Map<string, { total: number; pending: number }>();
  for (const s of subjects)
    for (const a of s.assessorIds) {
      const cur = out.get(a) ?? { total: 0, pending: 0 };
      cur.total++;
      if (!doneSet.has(`${s.key}:${a}`)) cur.pending++;
      out.set(a, cur);
    }
  return out;
}
