import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { MR_CATEGORIES, computeMusterRoll, monthRange, musterRollAccess, totalsOf, type Adjustment, type MrTotals } from '@/lib/musterRoll';

/** ?month=YYYY-MM → each category's status and totals, plus what this user may do. ?access=1 → just the access (for the menu). */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const access = await musterRollAccess({ id: (session.user as any).id, systemRole: (session.user as any).role });
  const sp = new URL(req.url).searchParams;
  if (sp.get('access')) return NextResponse.json({ access });
  if (!access.canView) return NextResponse.json({ error: 'Only HR & Admin, the Project Engineer and the Director can see Muster Rolls.' }, { status: 403 });

  const month = sp.get('month') || '';
  if (!monthRange(month)) return NextResponse.json({ error: 'month (YYYY-MM) is required' }, { status: 400 });
  const rolls = await prisma.musterRoll.findMany({ where: { month } });
  const categories = await Promise.all(
    MR_CATEGORIES.map(async (c) => {
      const roll = rolls.find((r) => r.category === c.key);
      const status = roll?.status ?? 'DRAFT';
      const frozen = roll?.snapshot as { totals: MrTotals } | null | undefined;
      const totals = status !== 'DRAFT' && frozen ? frozen.totals : totalsOf(await computeMusterRoll(month, c.key, (roll?.adjustments ?? {}) as Record<string, Adjustment>));
      return { key: c.key, title: c.title, status, totals };
    })
  );
  return NextResponse.json({ month, access, categories });
}
