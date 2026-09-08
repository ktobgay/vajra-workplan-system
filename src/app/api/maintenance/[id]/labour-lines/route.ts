import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isMechanicalHeadStrict } from '@/lib/org';

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const userId = (session.user as any).id;
  const allowed = await isMechanicalHeadStrict({ id: userId, systemRole: role });
  if (!allowed) {
    return NextResponse.json({ error: 'Only Director or the Mechanical unit head can add this — not Admin.' }, { status: 403 });
  }

  const record = await prisma.maintenanceRecord.findUnique({ where: { id: params.id } });
  if (!record) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const { workerId, regularHours, otHours } = await req.json();
  if (!workerId) return NextResponse.json({ error: 'workerId is required' }, { status: 400 });

  const worker = await prisma.worker.findUnique({ where: { id: workerId }, select: { dailyWage: true } });

  const count = await prisma.maintenanceLabourLine.count({ where: { recordId: params.id } });
  const row = await prisma.maintenanceLabourLine.create({
    data: {
      recordId: params.id,
      workerId,
      regularHours: regularHours === '' || regularHours == null ? null : Number(regularHours),
      otHours: otHours === '' || otHours == null ? null : Number(otHours),
      dayWage: worker?.dailyWage ?? null,
      order: count,
    },
    include: { worker: { select: { id: true, name: true, designation: true, dailyWage: true } } },
  });
  return NextResponse.json(row, { status: 201 });
}
