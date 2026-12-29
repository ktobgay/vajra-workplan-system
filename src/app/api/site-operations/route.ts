import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { dayFromISO } from '@/lib/workerOwnership';
import { siteOperations } from '@/lib/siteOperations';
import { SITE_OPERATIONS_SITE } from '@/lib/siteOperationsTypes';

/**
 * Site Operations (VCSC-2 only). ?date=YYYY-MM-DD is the browser's own today.
 * ?access=1: only whether to open it after signing in. ?count=1: only the menu number.
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (currentSite() !== SITE_OPERATIONS_SITE) return NextResponse.json({ canView: false, isHead: false });
  const me = { id: (session.user as any).id as string, role: (session.user as any).role as string };
  const q = new URL(req.url).searchParams;
  if (q.get('access')) {
    const isHead = (await prisma.orgNode.count({ where: { heads: { some: { userId: me.id } } } })) > 0;
    return NextResponse.json({ canView: isHead || me.role === 'ADMIN' || me.role === 'DIRECTOR', isHead });
  }
  const today = dayFromISO(q.get('date'));
  if (!today) return NextResponse.json({ error: 'date (YYYY-MM-DD) is required' }, { status: 400 });
  const found = await siteOperations(me, today);
  if (!found) return NextResponse.json({ canView: false, isHead: false });
  if (q.get('count')) return NextResponse.json({ canView: true, count: found.data.tasks.length });
  return NextResponse.json(found.data);
}
