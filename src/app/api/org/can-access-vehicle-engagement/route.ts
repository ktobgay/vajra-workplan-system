import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { isMechanicalHeadStrict } from '@/lib/org';

/**
 * Governs the "Vehicle Engagement" nav link/page (both its Engagement and
 * Maintenance tabs) — deliberately excludes Admin (confirmed decision),
 * unlike the older isMechanicalHead which still has the usual Admin/
 * Director bypass and governs other things.
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const allowed = await isMechanicalHeadStrict({ id: (session.user as any).id, systemRole: (session.user as any).role });
  return NextResponse.json({ allowed });
}
