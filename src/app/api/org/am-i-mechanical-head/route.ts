import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { isRealMechanicalHead } from '@/lib/org';

/** The real Mechanical unit head (no Admin/Director bypass) — may manage Master Data's Drivers & Vehicles. */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const allowed = await isRealMechanicalHead({ id: (session.user as any).id });
  return NextResponse.json({ allowed });
}
