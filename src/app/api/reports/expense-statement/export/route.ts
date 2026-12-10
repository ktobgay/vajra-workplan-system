import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { backfillMissingWages } from '@/lib/backfillWages';
import { prisma } from '@/lib/prisma';
import { statementRange, statementScope, statementWorkbook } from '@/lib/expenseStatement';
import { companyName, xlsxResponseHeaders } from '@/lib/storeRegisters';

/** Excel of the Expense Statement — same params as the JSON route. A month adds a sheet per week, a year a sheet per month. */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const scope = await statementScope({ id: (session.user as any).id, role: (session.user as any).role });
  if (!scope) return NextResponse.json({ error: 'The expense statement is for division, section and unit heads.' }, { status: 403 });
  await backfillMissingWages();

  const sp = new URL(req.url).searchParams;
  const range = statementRange(sp.get('period'), sp.get('anchor'));
  const nodeId = sp.get('node') || undefined;
  const node = nodeId ? await prisma.orgNode.findUnique({ where: { id: nodeId }, select: { name: true } }) : null;
  const scopeLabel = node?.name ?? scope.names.join(', ');
  const buf = await statementWorkbook(range, scope.rootIds, { keepEmpty: sp.get('empty') === '1', nodeId }, await companyName(), scopeLabel);
  const file = `Expense-Statement-${range.label.replace(/[^\w]+/g, '-').replace(/-+$/, '')}.xlsx`;
  return new NextResponse(buf as ArrayBuffer, { headers: xlsxResponseHeaders(file) });
}
