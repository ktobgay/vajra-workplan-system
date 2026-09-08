import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getRequisitionActionableNodeIds } from '@/lib/org';

/**
 * Which node ids the current user may fulfill/cancel a Manpower Requisition
 * for — deliberately narrower than /api/org/my-nodes for ADMIN (no blanket
 * "every node" bypass; only nodes they actually head, same as any other
 * head). The Manpower Requisitions page uses this instead of my-nodes to
 * decide which incoming/outgoing rows show an actionable Dispatch/Cancel
 * control versus a read-only "not your unit" note.
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const userId = (session.user as any).id;
  const role = (session.user as any).role;
  const ids = await getRequisitionActionableNodeIds(userId, role);
  return NextResponse.json(ids);
}
