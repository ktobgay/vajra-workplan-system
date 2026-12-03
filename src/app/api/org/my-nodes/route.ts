import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getHeadedNodesOnly, getNodesUserCanFill } from '@/lib/org';

// ?own=1 — only the nodes this user actually heads (plus unheaded nodes that
// fall back to them), even for Admin/Director. Used for the "My section /
// Everyone" toggle.
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const userId = (session.user as any).id;
  const role = (session.user as any).role;
  const own = new URL(req.url).searchParams.get('own') === '1';
  const nodes = own ? await getHeadedNodesOnly(userId) : await getNodesUserCanFill(userId, role);
  return NextResponse.json(nodes);
}
