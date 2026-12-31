import { NextRequest, NextResponse } from 'next/server';
import { parseAttendanceCode } from '@/lib/attendanceQr';
import type { AttendanceKind } from '@/lib/dailyAttendance';
import { createLeave, LeaveError, leaveBalanceFor, leavePerson, leaveSubjectWhere, leaveSupervisors } from '@/lib/leave';
import { prisma, runWithSite } from '@/lib/prisma';
import { normalizeSite } from '@/lib/sites';

/**
 * Self-service leave, used WITHOUT signing in. The scanned ID-card code is
 * what identifies the person, and it also says which site's database they are
 * in. Nothing private (CID, emergency contact, reasons) is ever returned here.
 */
async function withCard(raw: unknown, fn: (kind: AttendanceKind, id: string) => Promise<NextResponse>) {
  const card = typeof raw === 'string' ? parseAttendanceCode(raw) : null;
  if (!card || normalizeSite(card.site) !== card.site) {
    return NextResponse.json({ error: 'This isn’t a Vajra employee card. Please scan the QR code on your ID card.' }, { status: 400 });
  }
  return runWithSite(card.site, async () => {
    try {
      return await fn(card.kind, card.id);
    } catch (e) {
      if (e instanceof LeaveError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }
  });
}

const ymd = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

export async function GET(req: NextRequest) {
  return withCard(req.nextUrl.searchParams.get('code'), async (kind, id) => {
    const person = await leavePerson(kind, id);
    if (!person) throw new LeaveError('No active employee was found for this card.', 404);
    const [supervisors, balance, leaves] = await Promise.all([
      leaveSupervisors(kind, id, person.headIds),
      leaveBalanceFor(kind, id, person.joiningDate),
      prisma.leaveApplication.findMany({
        where: leaveSubjectWhere(kind, id),
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: { supervisor: { select: { name: true } } },
      }),
    ]);
    // This page needs no login, so it only says that a number is on file, never the number.
    const { headIds, phone, ...shown } = person;
    return NextResponse.json({
      person: { ...shown, hasPhone: !!phone },
      supervisors,
      // Their own balance under the leave policy (days only, no pay).
      policy: {
        workerLeave: balance.workerLeave,
        phase: balance.phase,
        phaseLabel: balance.phaseLabel,
        probationEndDate: balance.probationEndDate,
        rows: balance.rows.map((r) => ({ type: r.type, label: r.label, entitlementLabel: r.entitlementLabel, condition: r.condition, accrued: r.accrued, used: r.used, pending: r.pending, remaining: r.remaining })),
      },
      leaves: leaves.map((lv) => ({
        id: lv.id,
        serialNo: lv.serialNo,
        leaveType: lv.leaveType,
        fromDate: ymd(lv.fromDate),
        toDate: ymd(lv.toDate),
        totalDays: lv.totalDays,
        approvedFromDate: ymd(lv.approvedFromDate),
        approvedToDate: ymd(lv.approvedToDate),
        approvedDays: lv.approvedDays,
        supervisorName: lv.supervisor?.name || lv.supervisorName || '—',
        supervisorStatus: lv.supervisorStatus,
        finalStatus: lv.finalStatus,
      })),
    });
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  return withCard(body?.code, async (kind, id) => {
    await createLeave(kind, id, body);
    return NextResponse.json({ ok: true }, { status: 201 });
  });
}
