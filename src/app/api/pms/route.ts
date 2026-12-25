import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';
import {
  DEFAULT_PMS_CONFIG,
  computePmsMatrixAnalysis,
  computeWeightedPmsMetrics,
  getDefaultAssessmentPeriod,
  getDefaultDueDateForPeriod,
  inferDefaultTier,
  isPeriodOpenForAssessor,
  localMonth,
  normalizeCriteriaList,
  normalizeDeptAssessors,
  type PmsAssessmentRecord,
  type PmsAssessorReminder,
  type PmsConfig,
  type PmsHrFollowupRecord,
  type PmsHrStatus,
  type PmsTier,
} from '@/lib/pms';

// Who is asking, and what PMS lets them do. Admin's Allow/Block in Access
// Control wins over each normal rule:
// - pmsManage (normally Admin and Director): settings, everyone's marks, delete, remind;
// - pmsHr (normally the HR follow-up users named in PMS settings): HR follow-up;
// - pms (normally any of the above, or an assessor named in settings): open PMS.
async function getPmsActor() {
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
type PmsActor = NonNullable<Awaited<ReturnType<typeof getPmsActor>>>;

async function loadPmsConfig(): Promise<PmsConfig> {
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

async function loadSubjects(actor: PmsActor) {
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

function loadAssessmentList(value: unknown): PmsAssessmentRecord[] {
  return Array.isArray(value) ? (value as unknown as PmsAssessmentRecord[]) : [];
}

export async function GET(req: NextRequest) {
  const actor = await getPmsActor();
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // ?access=1: whether the menu shows PMS, and — once Admin has reminded this
  // assessor for the current month — how many people they still have to mark.
  if (req.nextUrl.searchParams.get('access')) {
    if (!actor.canView) return NextResponse.json({ access: { canView: false }, pendingForMe: 0 });
    const period = getDefaultAssessmentPeriod();
    const reminderRow = await prisma.systemSetting.findUnique({ where: { key: 'pms_assessor_reminders' } });
    const reminders = (reminderRow?.value && typeof reminderRow.value === 'object' ? reminderRow.value : {}) as Record<string, PmsAssessorReminder>;
    let pendingForMe = 0;
    if (reminders[`${period}:${actor.id}`] && isPeriodOpenForAssessor(period)) {
      const [{ subjects }, row] = await Promise.all([loadSubjects(actor), prisma.systemSetting.findUnique({ where: { key: `pms_assessments:${period}` } })]);
      const done = new Set(loadAssessmentList(row?.value).filter((a) => a.assessorId === actor.id).map((a) => `${a.subjectKind}:${a.subjectId}`));
      pendingForMe = subjects.filter((x) => x.canAssess && !done.has(`${x.subjectKind}:${x.subjectId}`)).length;
    }
    return NextResponse.json({ access: { canView: true }, pendingForMe });
  }
  if (!actor.canView) {
    return NextResponse.json({ error: 'PMS access is restricted to assigned assessors.' }, { status: 403 });
  }

  const period = req.nextUrl.searchParams.get('period') || getDefaultAssessmentPeriod();
  const settingKey = `pms_assessments:${period}`;
  const config = actor.config;

  const [{ subjects, orgNodes, users, assignedDeptIds, directSubjectSet }, assessRow, periodRows] = await Promise.all([
    loadSubjects(actor),
    prisma.systemSetting.findUnique({ where: { key: settingKey } }),
    prisma.systemSetting.findMany({
      where: { key: { startsWith: 'pms_assessments:' } },
      select: { key: true },
    }),
  ]);

  const savedList: PmsAssessmentRecord[] = Array.isArray(assessRow?.value) ? (assessRow.value as unknown as PmsAssessmentRecord[]) : [];
  // Strict confidentiality:
  // - Non-admin assessors ONLY see employees in their assigned departments, and ONLY their own submitted marks!
  // - Other employees' & other assessors' scores are NEVER returned to non-admin users.
  const visibleSubjects = actor.isAdminOrDirector ? subjects : subjects.filter((s) => s.canAssess);
  const visibleAssessments = actor.isAdminOrDirector
    ? savedList
    : savedList.filter((a) => a.assessorId === actor.id && (assignedDeptIds.has(a.departmentId) || directSubjectSet.has(`${a.subjectKind}:${a.subjectId}`)));

  const userNameMap = new Map(users.map((u) => [u.id, u.name]));
  // Admin view: who is set to mark each person (by unit or ticked directly).
  const assignedTo = new Map<string, string[]>();
  const addAssessor = (key: string, uid: string) => {
    const name = userNameMap.get(uid);
    if (!name) return;
    const list = assignedTo.get(key) || [];
    if (!list.includes(name)) list.push(name);
    assignedTo.set(key, list);
  };
  if (actor.isAdminOrDirector) {
    for (const s of subjects) for (const uid of config.deptAssessors[s.departmentId] || []) if (uid !== s.subjectId) addAssessor(`${s.subjectKind}:${s.subjectId}`, uid);
    for (const [uid, keys] of Object.entries(config.assessorSubjects || {})) for (const k of keys) addAssessor(k, uid);
  }
  const deptAssessorsDisplay = orgNodes.map((n) => {
    const ids = config.deptAssessors[n.id] || [];
    const assessors = ids.map((id) => ({ id, name: userNameMap.get(id) || 'User' }));
    return {
      orgNodeId: n.id,
      orgNodeName: n.name,
      assessorIds: ids,
      assessors,
      assessorName: ids.length ? assessors.map((a) => a.name).join(', ') : 'Not Assigned',
    };
  });

  const currentMonth = localMonth();
  const availablePeriods = Array.from(
    new Set([
      currentMonth,
      period,
      ...periodRows.map((r) => r.key.replace('pms_assessments:', '')).filter((p) => /^\d{4}-\d{2}$/.test(p)),
    ])
  ).sort((a, b) => b.localeCompare(a));

  const effectiveCanSeeHrMatrix = actor.canSeeHrMatrix;
  const { config: _config, ...actorWithAccess } = actor;

  const [hrFollowupRow, reminderRow] = await Promise.all([
    effectiveCanSeeHrMatrix
      ? prisma.systemSetting.findUnique({ where: { key: `pms_hr_followups:${period}` } })
      : Promise.resolve(null),
    prisma.systemSetting.findUnique({ where: { key: 'pms_assessor_reminders' } }),
  ]);
  const hrFollowups: PmsHrFollowupRecord[] = Array.isArray(hrFollowupRow?.value)
    ? (hrFollowupRow.value as unknown as PmsHrFollowupRecord[])
    : [];
  const allRemindersMap = (reminderRow?.value && typeof reminderRow.value === 'object' ? reminderRow.value : {}) as Record<string, PmsAssessorReminder>;
  const myReminder = allRemindersMap[`${period}:${actor.id}`] || null;
  const assessorReminders = actor.isAdminOrDirector
    ? Object.values(allRemindersMap).filter((r) => r.period === period)
    : [];

  return NextResponse.json({
    period,
    currentMonth,
    defaultPeriod: getDefaultAssessmentPeriod(),
    defaultDueDate: getDefaultDueDateForPeriod(period),
    periodOpenForAssessor: isPeriodOpenForAssessor(period),
    availablePeriods,
    actor: actorWithAccess,
    config,
    deptAssessorsDisplay,
    subjects: actor.isAdminOrDirector
      ? visibleSubjects.map((s) => ({ ...s, assessorNames: assignedTo.get(`${s.subjectKind}:${s.subjectId}`) || [] }))
      : visibleSubjects,
    assessments: visibleAssessments,
    hrFollowups,
    myReminder,
    assessorReminders,
    // For the settings (Admin / Director only).
    orgNodesList: actor.isAdminOrDirector ? orgNodes.map((n) => ({ id: n.id, name: n.name, type: n.type })) : [],
    users: actor.isAdminOrDirector ? users.map((u) => ({ id: u.id, name: u.name, designation: u.designation, systemRole: u.systemRole })) : [],
  });
}

export async function POST(req: NextRequest) {
  const actor = await getPmsActor();
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => null);
  const period = typeof body?.period === 'string' && /^\d{4}-\d{2}$/.test(body.period) ? body.period : getDefaultAssessmentPeriod();
  const subjectKind = ['USER', 'WORKER', 'DRIVER'].includes(body?.subjectKind) ? (body.subjectKind as 'USER' | 'WORKER' | 'DRIVER') : null;
  const subjectId = typeof body?.subjectId === 'string' ? body.subjectId : '';
  const tier: PmsTier = body?.tier === 'ABOVE_SUPERVISOR' ? 'ABOVE_SUPERVISOR' : 'BELOW_SUPERVISOR';
  const remarks = typeof body?.remarks === 'string' ? body.remarks.trim() : '';

  if (!subjectKind || !subjectId) {
    return NextResponse.json({ error: 'Valid subject details required' }, { status: 400 });
  }

  if (subjectKind === 'USER' && subjectId === actor.id) {
    return NextResponse.json({ error: 'Assessors cannot assess or give marks to themselves.' }, { status: 403 });
  }

  if (!actor.isAdminOrDirector && !isPeriodOpenForAssessor(period)) {
    return NextResponse.json({ error: `Assessments for ${period} are archived and locked (submission window 1st–10th closed).` }, { status: 403 });
  }

  const config = actor.config;
  // Name, designation and department are looked up here, never taken from the browser.
  const subject = (await loadSubjects(actor)).subjects.find((x) => x.subjectKind === subjectKind && x.subjectId === subjectId);
  if (!subject) return NextResponse.json({ error: 'That employee was not found.' }, { status: 404 });
  if (!subject.canAssess) {
    return NextResponse.json({ error: 'You are not an assigned Assessor for this employee.' }, { status: 403 });
  }
  const { name: subjectName, designation, departmentId, departmentName } = subject;

  const criteria = tier === 'ABOVE_SUPERVISOR' ? config.aboveCriteria : config.belowCriteria;
  const rawScores = (body?.scores && typeof body.scores === 'object' ? body.scores : {}) as Record<string, unknown>;
  const rawCritRemarks = (body?.criterionRemarks && typeof body.criterionRemarks === 'object' ? body.criterionRemarks : {}) as Record<string, unknown>;
  const cleanScores: Record<string, number> = {};
  const cleanCritRemarks: Record<string, string> = {};
  for (const c of criteria) {
    const n = Number(rawScores[c.id] ?? 0);
    const clamped = Math.max(0, Math.min(config.maxRating, Number.isNaN(n) ? 0 : n));
    cleanScores[c.id] = clamped;
    const critRemark = typeof rawCritRemarks[c.id] === 'string' ? (rawCritRemarks[c.id] as string).trim() : '';
    if ((clamped <= 1 || clamped >= config.maxRating) && !critRemark) {
      return NextResponse.json(
        { error: `Remark is required for "${c.title}" when rating is ${clamped <= 1 ? '1 or below' : config.maxRating}.` },
        { status: 400 }
      );
    }
    if (critRemark) cleanCritRemarks[c.id] = critRemark;
  }
  const metrics = computeWeightedPmsMetrics(cleanScores, criteria, config.maxRating);
  const matrix = computePmsMatrixAnalysis(cleanScores, criteria, config.maxRating);

  const recId = `${period}:${subjectKind}:${subjectId}:${actor.id}`;
  const newRecord: PmsAssessmentRecord = {
    id: recId,
    period,
    subjectKind,
    subjectId,
    subjectName,
    designation,
    departmentId,
    departmentName,
    tier,
    maxRating: config.maxRating,
    scores: cleanScores,
    criterionRemarks: cleanCritRemarks,
    totalScore: metrics.totalScore,
    maxPossible: metrics.maxPossible,
    percentage: metrics.percentage,
    grade: metrics.grade,
    wordRating: metrics.wordRating,
    recommendation: metrics.recommendation,
    matrixCategory: matrix.category,
    lackingAreas: matrix.lackingAreas,
    trainingPlan: matrix.trainingPlan,
    remarks,
    assessorId: actor.id,
    assessorName: actor.name,
    updatedAt: new Date().toISOString(),
  };

  const settingKey = `pms_assessments:${period}`;
  const existing = await prisma.systemSetting.findUnique({ where: { key: settingKey } });
  const list: PmsAssessmentRecord[] = Array.isArray(existing?.value) ? [...(existing.value as unknown as PmsAssessmentRecord[])] : [];
  const idx = list.findIndex((r) => r.id === recId);
  if (idx >= 0) list[idx] = newRecord;
  else list.unshift(newRecord);

  await prisma.systemSetting.upsert({
    where: { key: settingKey },
    create: { key: settingKey, value: list as any, updatedBy: actor.name },
    update: { value: list as any, updatedBy: actor.name },
  });

  return NextResponse.json({ ok: true, assessment: newRecord });
}

export async function DELETE(req: NextRequest) {
  const actor = await getPmsActor();
  if (!actor || !actor.isAdminOrDirector) {
    return NextResponse.json({ error: 'Only Admin/Director can delete assessments.' }, { status: 403 });
  }
  const id = req.nextUrl.searchParams.get('id') || '';
  const period = req.nextUrl.searchParams.get('period') || id.split(':')[0] || '';
  if (!id || !period) return NextResponse.json({ error: 'id and period required' }, { status: 400 });

  const settingKey = `pms_assessments:${period}`;
  const existing = await prisma.systemSetting.findUnique({ where: { key: settingKey } });
  const list: PmsAssessmentRecord[] = Array.isArray(existing?.value) ? (existing.value as unknown as PmsAssessmentRecord[]) : [];
  const next = list.filter((r) => r.id !== id);
  await prisma.systemSetting.upsert({
    where: { key: settingKey },
    create: { key: settingKey, value: next as any, updatedBy: actor.name },
    update: { value: next as any, updatedBy: actor.name },
  });
  return NextResponse.json({ ok: true });
}

export async function PUT(req: NextRequest) {
  const actor = await getPmsActor();
  if (!actor) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const isAssignedHrViewer = actor.isHrViewer;
  if (!actor.isAdminOrDirector && !isAssignedHrViewer) {
    return NextResponse.json({ error: 'Only Admin or assigned HR Follow-Up users can manage HR handoff & follow-ups.' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const action = body?.action as 'TRANSFER_TO_HR' | 'HR_FOLLOWUP_UPDATE' | 'NOTIFY_ASSESSORS' | undefined;
  const period = typeof body?.period === 'string' && /^\d{4}-\d{2}$/.test(body.period) ? body.period : getDefaultAssessmentPeriod();

  if (action === 'NOTIFY_ASSESSORS') {
    if (!actor.isAdminOrDirector) {
      return NextResponse.json({ error: 'Only Admin or Director can notify assessors.' }, { status: 403 });
    }
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    const dueDate = typeof body?.dueDate === 'string' && body.dueDate.trim() ? body.dueDate.trim() : getDefaultDueDateForPeriod(period);
    const customMsg = typeof body?.message === 'string' ? body.message.trim() : '';
    const row = await prisma.systemSetting.findUnique({ where: { key: 'pms_assessor_reminders' } });
    const map = { ...(row?.value && typeof row.value === 'object' ? (row.value as Record<string, PmsAssessorReminder>) : {}) };
    const nowIso = new Date().toISOString();
    let count = 0;
    for (const it of rawItems) {
      if (!it || typeof it.assessorId !== 'string' || !it.assessorId.trim()) continue;
      const assessorId = it.assessorId.trim();
      const assessorName = typeof it.assessorName === 'string' ? it.assessorName : 'Assessor';
      const pendingCount = Number(it.pendingCount ?? 0);
      const id = `${period}:${assessorId}`;
      map[id] = {
        id,
        period,
        assessorId,
        assessorName,
        pendingCount,
        dueDate,
        message: customMsg || `Your PMS assessment for ${period} (${pendingCount} pending) must be completed before ${dueDate}.`,
        sentBy: actor.name,
        sentAt: nowIso,
      };
      count++;
    }
    await prisma.systemSetting.upsert({
      where: { key: 'pms_assessor_reminders' },
      create: { key: 'pms_assessor_reminders', value: map as any, updatedBy: actor.name },
      update: { value: map as any, updatedBy: actor.name },
    });
    return NextResponse.json({ ok: true, count });
  }
  const subjectKind = ['USER', 'WORKER', 'DRIVER'].includes(body?.subjectKind) ? (body.subjectKind as 'USER' | 'WORKER' | 'DRIVER') : null;
  const subjectId = typeof body?.subjectId === 'string' ? body.subjectId.trim() : '';

  if (!subjectKind || !subjectId) {
    return NextResponse.json({ error: 'Valid subjectKind and subjectId required.' }, { status: 400 });
  }

  const key = `pms_hr_followups:${period}`;
  const existingRow = await prisma.systemSetting.findUnique({ where: { key } });
  const list: PmsHrFollowupRecord[] = Array.isArray(existingRow?.value)
    ? [...(existingRow.value as unknown as PmsHrFollowupRecord[])]
    : [];
  const recId = `${period}:${subjectKind}:${subjectId}`;
  const idx = list.findIndex((r) => r.id === recId);
  const nowIso = new Date().toISOString();

  if (action === 'TRANSFER_TO_HR') {
    const adminInstruction = typeof body?.adminInstruction === 'string' ? body.adminInstruction.trim() : '';
    const prev = idx >= 0 ? list[idx] : null;
    const record: PmsHrFollowupRecord = {
      id: recId,
      period,
      subjectKind,
      subjectId,
      subjectName: typeof body?.subjectName === 'string' ? body.subjectName : prev?.subjectName || 'Employee',
      designation: typeof body?.designation === 'string' ? body.designation : prev?.designation || '',
      departmentName: typeof body?.departmentName === 'string' ? body.departmentName : prev?.departmentName || '',
      avgPercentage: Number(body?.avgPercentage ?? prev?.avgPercentage ?? 0),
      matrixCategory: typeof body?.matrixCategory === 'string' ? body.matrixCategory : prev?.matrixCategory || '',
      lackingAreas: Array.isArray(body?.lackingAreas) ? body.lackingAreas : prev?.lackingAreas || [],
      trainingPlan: Array.isArray(body?.trainingPlan) ? body.trainingPlan : prev?.trainingPlan || [],
      actionNext: typeof body?.actionNext === 'string' ? body.actionNext : prev?.actionNext || '',
      adminInstruction: adminInstruction || prev?.adminInstruction || 'Review performance matrix and initiate required training/counselling.',
      transferredBy: actor.name,
      transferredAt: nowIso,
      hrStatus: prev?.hrStatus || 'PENDING_HR',
      hrActionTaken: prev?.hrActionTaken || '',
      hrUpdatedBy: prev?.hrUpdatedBy,
      hrUpdatedAt: prev?.hrUpdatedAt,
      followUpLogs: [
        ...(prev?.followUpLogs || []),
        {
          by: actor.name,
          note: adminInstruction ? `Transferred to HR: ${adminInstruction}` : 'Transferred to HR Department for action.',
          status: prev?.hrStatus || 'PENDING_HR',
          at: nowIso,
        },
      ],
    };
    if (idx >= 0) list[idx] = record;
    else list.unshift(record);

    await prisma.systemSetting.upsert({
      where: { key },
      create: { key, value: list as any, updatedBy: actor.name },
      update: { value: list as any, updatedBy: actor.name },
    });
    return NextResponse.json({ ok: true, followup: record });
  }

  if (action === 'HR_FOLLOWUP_UPDATE') {
    if (idx < 0) {
      return NextResponse.json({ error: 'Employee has not been transferred to HR yet.' }, { status: 404 });
    }
    const validStatuses: PmsHrStatus[] = ['PENDING_HR', 'IN_PROGRESS', 'TRAINING_SCHEDULED', 'COUNSELLED', 'COMPLETED'];
    const hrStatus: PmsHrStatus = validStatuses.includes(body?.hrStatus) ? body.hrStatus : list[idx].hrStatus;
    const hrActionTaken = typeof body?.hrActionTaken === 'string' ? body.hrActionTaken.trim() : list[idx].hrActionTaken;
    const hrDecision = typeof body?.hrDecision === 'string' ? body.hrDecision.trim() : list[idx].hrDecision;
    const hrOwner = typeof body?.hrOwner === 'string' ? body.hrOwner.trim() : list[idx].hrOwner;
    const targetDate = typeof body?.targetDate === 'string' ? body.targetDate.trim() : list[idx].targetDate;
    const followUpNote = typeof body?.followUpNote === 'string' ? body.followUpNote.trim() : '';

    const rawWeekly = body?.weeklyUpdate && typeof body.weeklyUpdate === 'object' ? body.weeklyUpdate : null;
    const nextWeekly = [...(list[idx].weeklyUpdates || [])];
    if (rawWeekly && typeof rawWeekly.note === 'string' && rawWeekly.note.trim()) {
      nextWeekly.push({
        weekLabel: typeof rawWeekly.weekLabel === 'string' && rawWeekly.weekLabel.trim() ? rawWeekly.weekLabel.trim() : `Week ${nextWeekly.length + 1}`,
        progress: typeof rawWeekly.progress === 'string' && rawWeekly.progress.trim() ? rawWeekly.progress.trim() : 'On Track',
        note: rawWeekly.note.trim(),
        by: actor.name,
        at: nowIso,
      });
    }

    const updated: PmsHrFollowupRecord = {
      ...list[idx],
      hrStatus,
      hrDecision,
      hrOwner,
      targetDate,
      hrActionTaken,
      hrUpdatedBy: actor.name,
      hrUpdatedAt: nowIso,
      weeklyUpdates: nextWeekly,
      followUpLogs: [
        ...(list[idx].followUpLogs || []),
        {
          by: actor.name,
          note: rawWeekly?.note?.trim()
            ? `[${rawWeekly.weekLabel || `Week ${nextWeekly.length}`}] (${rawWeekly.progress || 'Update'}) ${rawWeekly.note.trim()}`
            : followUpNote || `Status updated to ${hrStatus}${hrDecision ? ` · Decision: ${hrDecision}` : ''}${hrActionTaken ? ` — ${hrActionTaken}` : ''}`,
          status: hrStatus,
          at: nowIso,
        },
      ],
    };
    list[idx] = updated;
    await prisma.systemSetting.upsert({
      where: { key },
      create: { key, value: list as any, updatedBy: actor.name },
      update: { value: list as any, updatedBy: actor.name },
    });
    return NextResponse.json({ ok: true, followup: updated });
  }

  return NextResponse.json({ error: 'Unsupported PUT action' }, { status: 400 });
}
