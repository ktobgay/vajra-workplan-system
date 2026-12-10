import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { backfillMissingWages } from '@/lib/backfillWages';
import { buildStatement, statementRange, statementScope } from '@/lib/expenseStatement';

/**
 * Expense Statement for a day / week / month / year —
 * ?period=day|week|month|year&anchor=YYYY-MM-DD|YYYY-MM|YYYY[&empty=1][&node=<orgNodeId>].
 * Admin/Director see the whole company, any other head their own node(s).
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const scope = await statementScope({ id: (session.user as any).id, role: (session.user as any).role });
  if (!scope) return NextResponse.json({ error: 'The expense statement is for division, section and unit heads.' }, { status: 403 });
  await backfillMissingWages();

  const sp = new URL(req.url).searchParams;
  const range = statementRange(sp.get('period'), sp.get('anchor'));
  const st = await buildStatement(range, scope.rootIds, { keepEmpty: sp.get('empty') === '1', nodeId: sp.get('node') || undefined });
  return NextResponse.json({
    ...st,
    range: { ...st.range, from: st.range.from.toISOString().slice(0, 10), to: st.range.to.toISOString().slice(0, 10) },
    scope: scope.names,
  });
}
