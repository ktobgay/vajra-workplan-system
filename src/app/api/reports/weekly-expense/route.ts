import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getWeeklyExpenseTree, getExpenseTrend, mondayOf } from '@/lib/weeklyExpense';

const TREND_WEEKS = 8;

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as any)?.role;
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (role !== 'ADMIN' && role !== 'DIRECTOR') {
    return NextResponse.json({ error: 'Only Admin or Director can view the expense dashboard.' }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const weekStartParam = searchParams.get('weekStart');
  const weekStart = weekStartParam ? mondayOf(new Date(weekStartParam)) : mondayOf(new Date());
  const weekEnd = new Date(weekStart.getTime() + 6 * 86400000 + 86399999);

  const [{ tree, companyTotals, topSites }, trend] = await Promise.all([
    getWeeklyExpenseTree(weekStart, weekEnd),
    getExpenseTrend(weekStart, TREND_WEEKS),
  ]);

  return NextResponse.json({
    weekStart: weekStart.toISOString().slice(0, 10),
    weekEnd: weekEnd.toISOString().slice(0, 10),
    tree,
    companyTotals,
    topSites,
    trend,
  });
}
