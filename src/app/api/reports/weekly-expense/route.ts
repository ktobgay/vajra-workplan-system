import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getWeeklyExpenseTree, getExpenseTrend, mondayOf, subtreeNodeIds } from '@/lib/weeklyExpense';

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
  const role = (session.user as any).role;
  const userId = (session.user as any).id;

  let scope: { id: string; name: string; type: string }[] | null = null;
  if (role !== 'ADMIN' && role !== 'DIRECTOR') {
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

  const { searchParams } = new URL(req.url);
  const weekStartParam = searchParams.get('weekStart');
  const weekStart = weekStartParam ? mondayOf(new Date(weekStartParam)) : mondayOf(new Date());
  const weekEnd = new Date(weekStart.getTime() + 6 * 86400000 + 86399999);

  const rootIds = scope?.map((n) => n.id);
  const scopeIds = rootIds ? await subtreeNodeIds(rootIds) : undefined;
  const [{ tree, companyTotals, topSites }, trend] = await Promise.all([
    getWeeklyExpenseTree(weekStart, weekEnd, rootIds),
    getExpenseTrend(weekStart, TREND_WEEKS, scopeIds),
  ]);

  return NextResponse.json({
    weekStart: weekStart.toISOString().slice(0, 10),
    weekEnd: weekEnd.toISOString().slice(0, 10),
    scope,
    tree,
    companyTotals,
    topSites,
    trend,
  });
}
