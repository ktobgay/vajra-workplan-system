import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { canManageStoreProcurementMasterData } from '@/lib/org';

/**
 * Deliberately narrower than the Store & Procurement checks used elsewhere
 * (Tool Checkouts, sidebar nav) — no ADMIN/DIRECTOR bypass. Governs whether
 * Master Data's "Store & Procurement" tab shows at all, and whether its
 * add/edit/delete controls render.
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const allowed = await canManageStoreProcurementMasterData({ id: (session.user as any).id });
  return NextResponse.json({ allowed });
}
