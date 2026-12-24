import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { HR_STATUSES, type PmsHrStatus } from '@/lib/pms';
import { SUBJECT_KINDS, combineResults, isPeriod, loadPmsConfig, loadPmsSubjects, pmsAccessFor, type SubjectKind } from '@/lib/pmsServer';

type Log = { by: string; note: string; status: string; at: string };
type Weekly = { weekLabel: string; progress: string; note: string; by: string; at: string };

async function actor() {
  const session = await getServerSession(authOptions);
  const u = session?.user as { id?: string; role?: string; name?: string } | undefined;
  if (!u?.id) return null;
  const config = await loadPmsConfig();
  return { id: u.id, name: u.name || 'User', config, access: await pmsAccessFor({ id: u.id, role: u.role }, config) };
}

const str = (v: unknown, max = 1000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Send a person's month result to HR (PMS managers). Sending again refreshes the result and keeps HR's work. */
export async function POST(req: Request) {
  const a = await actor();
  if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!a.access.isManager) return NextResponse.json({ error: 'Only Admin and Director can send results to HR.' }, { status: 403 });
  const body = await req.json().catch(() => null);
  const kind = body?.subjectKind as SubjectKind;
  if (!isPeriod(body?.period) || !SUBJECT_KINDS.includes(kind) || typeof body?.subjectId !== 'string') {
    return NextResponse.json({ error: 'Pick a month and a person.' }, { status: 400 });
  }
  const period: string = body.period;
  const [{ subjects }, rows] = await Promise.all([loadPmsSubjects(a.config), prisma.pmsAssessment.findMany({ where: { period, subjectKind: kind, subjectId: body.subjectId } })]);
  if (rows.length === 0) return NextResponse.json({ error: 'Nobody has marked this person for the month yet.' }, { status: 400 });
  const key = `${kind}:${body.subjectId}`;
  const result = combineResults(subjects.filter((s) => s.key === key), rows).get(key)!;
  const latest = rows.sort((x, y) => y.updatedAt.getTime() - x.updatedAt.getTime())[0];
  const instruction = str(body?.instruction) || 'Review the PMS result and arrange the training or counselling it needs.';
  const now = new Date().toISOString();

  const prev = await prisma.pmsHrFollowup.findUnique({ where: { period_subjectKind_subjectId: { period, subjectKind: kind, subjectId: body.subjectId } } });
  const logs = [...((prev?.logs as Log[]) ?? []), { by: a.name, note: `Sent to HR: ${instruction}`, status: prev?.status ?? 'PENDING_HR', at: now }];
  const data = {
    subjectName: latest.subjectName,
    designation: latest.designation,
    unitName: latest.unitName,
    avgPercentage: result.avgPercentage ?? 0,
    matrixCategory: result.matrixCategory ?? '',
    lackingAreas: result.lackingAreas,
    trainingPlan: result.trainingPlan,
    actionNext: result.actionNext,
    instruction,
    sentBy: a.name,
    sentAt: new Date(),
    logs,
  };
  const saved = await prisma.pmsHrFollowup.upsert({
    where: { period_subjectKind_subjectId: { period, subjectKind: kind, subjectId: body.subjectId } },
    create: { period, subjectKind: kind, subjectId: body.subjectId, ...data },
    update: data,
  });
  return NextResponse.json({ ok: true, followup: saved });
}

/** HR records what was done: status, decision, owner, target date, action and a weekly progress note. */
export async function PATCH(req: Request) {
  const a = await actor();
  if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!a.access.isHr && !a.access.isManager) return NextResponse.json({ error: 'Only HR, Admin and Director can update HR follow-ups.' }, { status: 403 });
  const body = await req.json().catch(() => null);
  const row = typeof body?.id === 'string' ? await prisma.pmsHrFollowup.findUnique({ where: { id: body.id } }) : null;
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const status: PmsHrStatus = HR_STATUSES.some((s) => s.key === body?.status) ? body.status : (row.status as PmsHrStatus);
  const now = new Date().toISOString();
  const weekly = [...((row.weeklyUpdates as Weekly[]) ?? [])];
  const weekNote = str(body?.weekly?.note);
  if (weekNote) {
    weekly.push({ weekLabel: str(body.weekly.weekLabel, 60) || `Week ${weekly.length + 1}`, progress: str(body.weekly.progress, 60) || 'On track', note: weekNote, by: a.name, at: now });
  }
  const decision = typeof body?.decision === 'string' ? str(body.decision, 200) : row.decision;
  const owner = typeof body?.owner === 'string' ? str(body.owner, 200) : row.owner;
  const targetDate = typeof body?.targetDate === 'string' ? str(body.targetDate, 10) : row.targetDate;
  const actionTaken = typeof body?.actionTaken === 'string' ? str(body.actionTaken, 2000) : row.actionTaken;
  const label = HR_STATUSES.find((s) => s.key === status)?.label ?? status;
  const note = weekNote ? `${weekly[weekly.length - 1].weekLabel} (${weekly[weekly.length - 1].progress}): ${weekNote}` : str(body?.note) || `Status: ${label}${decision ? ` · ${decision}` : ''}`;
  const logs = [...((row.logs as Log[]) ?? []), { by: a.name, note, status, at: now }];

  const saved = await prisma.pmsHrFollowup.update({
    where: { id: row.id },
    data: { status, decision, owner, targetDate, actionTaken, weeklyUpdates: weekly, logs, updatedBy: a.name },
  });
  return NextResponse.json({ ok: true, followup: saved });
}
