// PMS on the server: who is asking, the settings, and who each assessor may mark.
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';
import { DEFAULT_PMS_CONFIG, inferDefaultTier, normalizeCriteriaList, normalizeDeptAssessors, type PmsAssessmentRecord, type PmsConfig } from '@/lib/pms';

// Who is asking, and what PMS lets them do. Admin's Allow/Block in Access
// Control wins over each normal rule:
// - pmsManage (normally Admin and Director): settings, everyone's marks, delete, remind;
// - pmsHr (normally the HR follow-up users named in PMS settings): HR follow-up;
// - pms (normally any of the above, or an assessor named in settings): open PMS.
export async function getPmsActor() {
  const session = await getServerSession(authOptions);
  const me = session?.user as { id?: string; role?: string; name?: string } | undefined;
  if (!me?.id) return null;
  const config = await loadPmsConfig();
  const isAdminOrDirector = await can(me, 'pmsManage', isAdminOrDirectorRole(me.role));
  const isHrViewer = await can(me, 'pmsHr', (config.hrViewerIds || []).includes(me.id));
  const isAssessor =
    Object.values(config.deptAssessors || {}).some((ids) => ids.includes(me.id!)) || (config.assessorSubjects?.[me.id]?.length ?? 0) > 0;
  const canView = await can(me, 'pms', isAdminOrDirector || isHrViewer || isAssessor);
  return {
    id: me.id,
    name: me.name || 'User',
    role: me.role || 'STAFF',
    isAdminOrDirector,
    isHrViewer,
    isHrHead: isHrViewer,
    canSeeHrMatrix: isAdminOrDirector || isHrViewer,
    canView,
    config,
  };
}
export type PmsActor = NonNullable<Awaited<ReturnType<typeof getPmsActor>>>;

export async function loadPmsConfig(): Promise<PmsConfig> {
  const row = await prisma.systemSetting.findUnique({ where: { key: 'pms_config' } });
  const val = (row?.value as Partial<PmsConfig> | undefined) || {};
  return {
    maxRating: typeof val.maxRating === 'number' && val.maxRating >= 2 ? val.maxRating : DEFAULT_PMS_CONFIG.maxRating,
    belowCriteria: normalizeCriteriaList(val.belowCriteria, DEFAULT_PMS_CONFIG.belowCriteria),
    aboveCriteria: normalizeCriteriaList(val.aboveCriteria, DEFAULT_PMS_CONFIG.aboveCriteria),
    deptAssessors: normalizeDeptAssessors(val.deptAssessors),
    designatedAssessors: Array.isArray(val.designatedAssessors)
      ? val.designatedAssessors.filter(
          (x): x is { userId: string; departmentId: string } =>
            !!x && typeof x.userId === 'string' && x.userId.trim().length > 0 && typeof x.departmentId === 'string' && x.departmentId.trim().length > 0
        )
      : [],
    assessorSubjects:
      val.assessorSubjects && typeof val.assessorSubjects === 'object'
        ? Object.fromEntries(
            Object.entries(val.assessorSubjects as Record<string, unknown>).map(([k, v]) => [
              k,
              Array.isArray(v) ? Array.from(new Set(v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0))) : [],
            ])
          )
        : {},
    hrViewerIds: Array.isArray(val.hrViewerIds) ? val.hrViewerIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [],
  };
}

export async function loadSubjects(actor: PmsActor) {
  const config = actor.config;
  const [orgNodes, users, workers, drivers, headLinks] = await Promise.all([
    prisma.orgNode.findMany({ orderBy: { order: 'asc' }, select: { id: true, name: true, type: true } }),
    prisma.user.findMany({
      where: { active: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, designation: true, systemRole: true },
    }),
    // PMS covers management / users, technicians and drivers only.
    prisma.worker.findMany({
      where: { active: true, category: 'TECHNICIAN' },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, designation: true, category: true, orgNodeId: true, orgNode: { select: { name: true } } },
    }),
    prisma.driverVehicle.findMany({
      where: { active: true },
      orderBy: { driverName: 'asc' },
      select: { id: true, driverName: true, vehicle: true, orgNodeId: true, orgNode: { select: { name: true } } },
    }),
    prisma.orgNodeHead.findMany({ select: { orgNodeId: true, userId: true } }),
  ]);

  // Which departments is this actor allowed to assess? (1 to 3 assessors per department)
  const assignedDeptIds = new Set<string>();
  for (const [orgId, assessorUserIds] of Object.entries(config.deptAssessors || {})) {
    if (assessorUserIds.includes(actor.id)) assignedDeptIds.add(orgId);
  }
  const directSubjectSet = new Set(config.assessorSubjects?.[actor.id] || []);
  const userDeptMap = new Map<string, string>();
  for (const h of headLinks) {
    if (!userDeptMap.has(h.userId)) userDeptMap.set(h.userId, h.orgNodeId);
  }
  const orgNameMap = new Map(orgNodes.map((n) => [n.id, n.name]));

  const canAssessDept = (deptId: string) => {
    if (actor.isAdminOrDirector) return true;
    return assignedDeptIds.has(deptId);
  };

  const subjects = [
    ...users.map((u) => {
      const deptId = userDeptMap.get(u.id) || 'MANAGEMENT';
      const deptName = orgNameMap.get(deptId) || 'Management';
      const isSelf = u.id === actor.id;
      return {
        subjectKind: 'USER' as const,
        subjectId: u.id,
        name: u.name,
        designation: u.designation || u.systemRole,
        departmentId: deptId,
        departmentName: deptName,
        defaultTier: inferDefaultTier('USER', u.designation || '', u.systemRole),
        isSelf,
        canAssess: isSelf ? false : actor.isAdminOrDirector || canAssessDept(deptId) || directSubjectSet.has(`USER:${u.id}`),
      };
    }),
    ...workers.map((w) => {
      const deptId = w.orgNodeId || 'SITE';
      return {
        subjectKind: 'WORKER' as const,
        subjectId: w.id,
        name: w.name,
        designation: w.designation,
        category: w.category,
        departmentId: deptId,
        departmentName: w.orgNode?.name || 'Site Operations',
        defaultTier: inferDefaultTier('WORKER', w.designation),
        canAssess: actor.isAdminOrDirector || canAssessDept(deptId) || directSubjectSet.has(`WORKER:${w.id}`),
      };
    }),
    ...drivers.map((d) => {
      const deptId = d.orgNodeId || 'DRIVERS';
      return {
        subjectKind: 'DRIVER' as const,
        subjectId: d.id,
        name: d.driverName,
        designation: d.vehicle || 'Driver',
        departmentId: deptId,
        departmentName: d.orgNode?.name || 'Drivers & Vehicles',
        defaultTier: inferDefaultTier('DRIVER', 'Driver'),
        canAssess: actor.isAdminOrDirector || canAssessDept(deptId) || directSubjectSet.has(`DRIVER:${d.id}`),
      };
    }),
  ];
  return { subjects, orgNodes, users, assignedDeptIds, directSubjectSet };
}

export function loadAssessmentList(value: unknown): PmsAssessmentRecord[] {
  return Array.isArray(value) ? (value as unknown as PmsAssessmentRecord[]) : [];
}
