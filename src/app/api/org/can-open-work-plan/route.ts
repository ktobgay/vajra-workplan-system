import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { canOpenWorkPlan } from '@/lib/org';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const allowed = await canOpenWorkPlan({ id: (session.user as any).id, systemRole: (session.user as any).role });
  return NextResponse.json({ allowed });
}
