import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 });
  const role = (session.user as any).role;

  const nodes = await prisma.orgNode.findMany({
    orderBy: [{ type: 'asc' }, { order: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, type: true, shiftStartTime: true, shiftLateAfter: true },
  });

  return NextResponse.json({
    nodes,
    canManage: role === 'ADMIN' || role === 'DIRECTOR',
  });
}

export async function PUT(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 });
  const role = (session.user as any).role;
  if (role !== 'ADMIN' && role !== 'DIRECTOR') {
    return NextResponse.json({ error: 'Only Admin or Director can configure department shifts.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const orgNodeId = typeof body.orgNodeId === 'string' ? body.orgNodeId : '';
  const shiftStartTime = typeof body.shiftStartTime === 'string' && body.shiftStartTime.trim() ? body.shiftStartTime.trim() : null;
  const shiftLateAfter = typeof body.shiftLateAfter === 'string' && body.shiftLateAfter.trim() ? body.shiftLateAfter.trim() : null;

  if (!orgNodeId) return NextResponse.json({ error: 'orgNodeId is required.' }, { status: 400 });

  const node = await prisma.orgNode.update({
    where: { id: orgNodeId },
    data: { shiftStartTime, shiftLateAfter },
    select: { id: true, name: true, type: true, shiftStartTime: true, shiftLateAfter: true },
  });

  return NextResponse.json({ node });
}
