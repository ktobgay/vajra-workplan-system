import { NextResponse } from 'next/server';
import { backfillMissingWages } from '@/lib/backfillWages';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getWeeklyExpenseTree, getExpenseTrend, getExpenseTrendBuckets, mondayOf, subtreeNodeIds } from '@/lib/weeklyExpense';
import { can, isAdminOrDirectorRole, overrideFor } from '@/lib/access';

const TREND_WEEKS = 8;

/**
 * Admin/Director see the whole company. Any other division/section/unit head
 * sees their own dashboard: the node(s) they head and everything beneath
 * them (a division head sees its sections and units too, even ones with their
 * own head — it's oversight of spending, not who fills the roster).
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // Blank pay rates on roster rows are taken from Master Data.
  await backfillMissingWages();
  const role = (session.user as any).role;
  const userId = (session.user as any).id;

  if ((await overrideFor(userId, 'dashboard')) === false) return NextResponse.json({ error: 'You don\'t have access to the Dashboard. Ask Admin if you need it.' }, { status: 403 });
  let scope: { id: string; name: string; type: string }[] | null = null;
  if (!(await can(session.user as any, 'dashboard', isAdminOrDirectorRole(role)))) {
    const headed = await prisma.orgNode.findMany({
      where: { heads: { some: { userId } } },
      select: { id: true, name: true, type: true },
      orderBy: { order: 'asc' },
    });
    if (headed.length === 0) {
      return NextResponse.json({ error: 'The expense dashboard is for division, section and unit heads.' }, { status: 403 });
    }
    scope = headed;
  }

  // period=week (weekStart=YYYY-MM-DD), month (month=YYYY-MM) or year (year=YYYY).
  const { searchParams } = new URL(req.url);
  const period = searchParams.get('period') === 'month' ? 'month' : searchParams.get('period') === 'year' ? 'year' : 'week';
  const endOf = (nextStart: Date) => new Date(nextStart.getTime() - 1);
  const monthStart = (y: number, m: number) => new Date(Date.UTC(y, m, 1));

  let weekStart: Date;
  let weekEnd: Date;
  let trendBuckets: { label: string; start: Date; end: Date }[] | null = null;
  if (period === 'month') {
    const m = /^(\d{4})-(\d{2})$/.exec(searchParams.get('month') ?? '');
    const now = new Date();
    const y = m ? Number(m[1]) : now.getUTCFullYear();
    const mo = m ? Number(m[2]) - 1 : now.getUTCMonth();
    weekStart = monthStart(y, mo);
    weekEnd = endOf(monthStart(y, mo + 1));
    // Trend: the 12 months up to and including this one.
    trendBuckets = Array.from({ length: 12 }, (_, i) => {
      const s = monthStart(y, mo - 11 + i);
      return { label: s.toISOString().slice(0, 7), start: s, end: endOf(monthStart(s.getUTCFullYear(), s.getUTCMonth() + 1)) };
    });
  } else if (period === 'year') {
    const y = Number(searchParams.get('year')) || new Date().getUTCFullYear();
    weekStart = monthStart(y, 0);
    weekEnd = endOf(monthStart(y + 1, 0));
    // Trend: each month of that year.
    trendBuckets = Array.from({ length: 12 }, (_, i) => ({
      label: monthStart(y, i).toISOString().slice(0, 7),
      start: monthStart(y, i),
      end: endOf(monthStart(y, i + 1)),
    }));
  } else {
    const weekStartParam = searchParams.get('weekStart');
    weekStart = weekStartParam ? mondayOf(new Date(weekStartParam)) : mondayOf(new Date());
    weekEnd = new Date(weekStart.getTime() + 6 * 86400000 + 86399999);
  }

  const rootIds = scope?.map((n) => n.id);
  const scopeIds = rootIds ? await subtreeNodeIds(rootIds) : undefined;
  const [{ tree, companyTotals, topSites }, trend] = await Promise.all([
    getWeeklyExpenseTree(weekStart, weekEnd, rootIds),
    trendBuckets ? getExpenseTrendBuckets(trendBuckets, scopeIds) : getExpenseTrend(weekStart, TREND_WEEKS, scopeIds),
  ]);

  return NextResponse.json({
    period,
    weekStart: weekStart.toISOString().slice(0, 10),
    weekEnd: weekEnd.toISOString().slice(0, 10),
    scope,
    tree,
    companyTotals,
    topSites,
    trend,
  });
}
