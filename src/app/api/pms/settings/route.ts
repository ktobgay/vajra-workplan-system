import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';
import { DEFAULT_PMS_CONFIG, normalizeCriteriaList, normalizeDeptAssessors, type PmsConfig } from '@/lib/pms';

const ids = (v: unknown) => (Array.isArray(v) ? Array.from(new Set(v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0))) : []);

/**
 * Saves the PMS settings (criteria, rating scale, assessors per unit,
 * employees assigned to an assessor directly, HR follow-up users) — Admin and
 * Director only (Access Control: "Run PMS for the whole company"). Unknown
 * units and users are dropped.
 */
export async function PUT(req: NextRequest) {
  const session = await getServerSession(authOptions);
  const me = session?.user as { id?: string; role?: string; name?: string } | undefined;
  if (!me?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await can(me, 'pmsManage', isAdminOrDirectorRole(me.role)))) {
    return NextResponse.json({ error: 'Only Admin or Director can change the PMS settings.' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const raw = (body?.value && typeof body.value === 'object' ? body.value : null) as Partial<PmsConfig> | null;
  if (!raw) return NextResponse.json({ error: 'Settings are required.' }, { status: 400 });

  const maxRating = Math.floor(Number(raw.maxRating));
  if (!(maxRating >= 2 && maxRating <= 10)) return NextResponse.json({ error: 'The rating scale must be between 2 and 10.' }, { status: 400 });

  const [units, users] = await Promise.all([
    prisma.orgNode.findMany({ select: { id: true } }),
    prisma.user.findMany({ where: { active: true }, select: { id: true } }),
  ]);
  const unitIds = new Set(units.map((u) => u.id));
  const userIds = new Set(users.map((u) => u.id));

  const deptAssessors: Record<string, string[]> = {};
  for (const [unit, list] of Object.entries(normalizeDeptAssessors(raw.deptAssessors))) {
    const keep = list.filter((u) => userIds.has(u));
    if (unitIds.has(unit) && keep.length) deptAssessors[unit] = keep;
  }
  const assessorSubjects: Record<string, string[]> = {};
  if (raw.assessorSubjects && typeof raw.assessorSubjects === 'object') {
    for (const [assessor, list] of Object.entries(raw.assessorSubjects as Record<string, unknown>)) {
      const keep = ids(list).filter((k) => /^(USER|WORKER|DRIVER):.+/.test(k));
      if (userIds.has(assessor) && keep.length) assessorSubjects[assessor] = keep;
    }
  }
  const value: PmsConfig = {
    maxRating,
    belowCriteria: normalizeCriteriaList(raw.belowCriteria, DEFAULT_PMS_CONFIG.belowCriteria),
    aboveCriteria: normalizeCriteriaList(raw.aboveCriteria, DEFAULT_PMS_CONFIG.aboveCriteria),
    deptAssessors,
    designatedAssessors: Array.isArray(raw.designatedAssessors)
      ? raw.designatedAssessors
          .filter((x) => !!x && userIds.has(x.userId))
          // No department is picked any more; one left from before is kept only if it still exists.
          .map((x) => ({ userId: x.userId, departmentId: typeof x.departmentId === 'string' && unitIds.has(x.departmentId) ? x.departmentId : '' }))
      : [],
    assessorSubjects,
    hrViewerIds: ids(raw.hrViewerIds).filter((u) => userIds.has(u)),
  };

  await prisma.systemSetting.upsert({
    where: { key: 'pms_config' },
    create: { key: 'pms_config', value: value as any, updatedBy: me.name ?? null },
    update: { value: value as any, updatedBy: me.name ?? null },
  });
  return NextResponse.json({ ok: true, config: value });
}
