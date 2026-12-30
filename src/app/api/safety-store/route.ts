import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { answer, bringOldItems, canUseSafetyStore, safetyAlerts, safetySession, safetyStoreData } from '@/lib/safetyStore';
import { isConstructionSafetySupervisionHead } from '@/lib/org';

/** Safety Store (VCSC-2). ?access=1: only whether this person has it, and the stock alerts for the menu. */
export async function GET(req: Request) {
  if (new URL(req.url).searchParams.get('access')) {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const user = { id: (session.user as any).id as string, systemRole: (session.user as any).role as string };
    if (!(await canUseSafetyStore(user))) return NextResponse.json({ allowed: false });
    // STAFF: only the real head passes, not someone given it in Access Control.
    const isHead = await isConstructionSafetySupervisionHead({ id: user.id, systemRole: 'STAFF' });
    return NextResponse.json({ allowed: true, isHead, ...(await safetyAlerts()) });
  }
  const s = await safetySession();
  if (s.error) return s.error;
  return NextResponse.json(await safetyStoreData());
}

/** Brings the items of the old Safety Store (under Store & Procurement) over. */
export async function POST() {
  const s = await safetySession();
  if (s.error) return s.error;
  return answer(() => bringOldItems());
}
