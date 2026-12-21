import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { leaveBalanceFor } from '@/lib/leave';
import { loadUnits } from '@/lib/personUnit';

const ymd = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

/**
 * The signed-in person's own profile: service stage, this year's attendance,
 * leave balance and leave applications. (Others are looked up on the Leave page.)
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  const meId = (session?.user as { id?: string } | undefined)?.id;
  if (!meId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { id: meId },
    select: { id: true, name: true, eid: true, designation: true, joiningDate: true },
  });
  if (!user) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const now = new Date();
  const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const joiningDate = ymd(user.joiningDate);
  const [units, leaveBalance, attendance, leaves] = await Promise.all([
    loadUnits(),
    leaveBalanceFor('USER', user.id, joiningDate),
    prisma.dailyAttendance.groupBy({ by: ['status'], where: { userId: user.id, date: { gte: yearStart } }, _count: { _all: true } }),
    prisma.leaveApplication.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { id: true, serialNo: true, leaveType: true, fromDate: true, toDate: true, totalDays: true, approvedDays: true, finalStatus: true, supervisorStatus: true, reason: true, emergencyOverride: true },
    }),
  ]);

  const { dailyRate, encashmentAmount, ...balance } = leaveBalance;
  void dailyRate;
  void encashmentAmount;
  return NextResponse.json({
    profile: {
      name: user.name,
      eid: user.eid,
      designation: user.designation,
      department: units.unitNames({ kind: 'USER', id: user.id }),
      joiningDate,
      attendance: Object.fromEntries(attendance.map((a) => [a.status, a._count._all])),
      leaveBalance: balance,
      leaves: leaves.map((lv) => ({ ...lv, fromDate: ymd(lv.fromDate), toDate: ymd(lv.toDate) })),
    },
  });
}
