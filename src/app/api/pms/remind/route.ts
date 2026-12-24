import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getDefaultDueDateForPeriod } from '@/lib/pms';
import { isPeriod, loadPmsConfig, loadPmsSubjects, pendingByAssessor, pmsAccessFor } from '@/lib/pmsServer';

/**
 * Remind every assessor who still has people to mark for the month. They see
 * the note on the PMS page and a count next to PMS in the menu.
 */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  const u = session?.user as { id?: string; role?: string; name?: string } | undefined;
  if (!u?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const config = await loadPmsConfig();
  const access = await pmsAccessFor({ id: u.id, role: u.role }, config);
  if (!access.isManager) return NextResponse.json({ error: 'Only Admin and Director can remind assessors.' }, { status: 403 });

  const body = await req.json().catch(() => null);
  if (!isPeriod(body?.period)) return NextResponse.json({ error: 'Pick a month.' }, { status: 400 });
  const period: string = body.period;
  const dueDate = typeof body?.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate) ? body.dueDate : getDefaultDueDateForPeriod(period);
  const custom = typeof body?.message === 'string' ? body.message.trim().slice(0, 500) : '';

  const [{ subjects }, done] = await Promise.all([
    loadPmsSubjects(config),
    prisma.pmsAssessment.findMany({ where: { period }, select: { subjectKind: true, subjectId: true, assessorId: true } }),
  ]);
  const pending = [...pendingByAssessor(subjects, done).entries()].filter(([, p]) => p.pending > 0);
  for (const [assessorId, p] of pending) {
    const message = custom || `Please finish your PMS marks for ${period}: ${p.pending} of ${p.total} still to do, by ${dueDate}.`;
    await prisma.pmsReminder.upsert({
      where: { period_assessorId: { period, assessorId } },
      create: { period, assessorId, pendingCount: p.pending, dueDate, message, sentBy: u.name || 'User' },
      update: { pendingCount: p.pending, dueDate, message, sentBy: u.name || 'User', sentAt: new Date() },
    });
  }
  return NextResponse.json({ ok: true, count: pending.length });
}
