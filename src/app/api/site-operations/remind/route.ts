import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { dayFromISO } from '@/lib/workerOwnership';
import { siteOperations } from '@/lib/siteOperations';
import { SITE_OPERATIONS_SITE } from '@/lib/siteOperationsTypes';

/** Remind the head behind one row of the sender's own list: { key, date }. It shows on that head's Site Operations page. */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (currentSite() !== SITE_OPERATIONS_SITE) return NextResponse.json({ error: 'Not available on this site.' }, { status: 404 });
  const me = { id: (session.user as any).id as string, role: (session.user as any).role as string };
  const { key, date } = await req.json().catch(() => ({}));
  const today = dayFromISO(date);
  if (typeof key !== 'string' || !today) return NextResponse.json({ error: 'key and date are required' }, { status: 400 });

  // Only what is on the sender's own list right now can be reminded about, so nobody can write to just anyone.
  const to = (await siteOperations(me, today))?.recipients.get(key);
  if (!to) return NextResponse.json({ error: 'This is already done, or not yours to remind about. Refresh the page.' }, { status: 409 });
  const sentAt = new Date();
  const fromName = session.user?.name || 'Project Coordinator';
  await prisma.$transaction([
    prisma.siteReminder.deleteMany({ where: { sentAt: { lt: new Date(sentAt.getTime() - 60 * 86_400_000) } } }),
    ...to.userIds.map((toUserId) => prisma.siteReminder.upsert({ where: { key_toUserId: { key, toUserId } }, create: { key, toUserId, fromName, sentAt }, update: { fromName, sentAt } })),
  ]);
  return NextResponse.json({ ok: true, names: to.names, sentAt });
}
