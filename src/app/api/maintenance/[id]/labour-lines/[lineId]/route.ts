import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isMechanicalHeadStrict } from '@/lib/org';

async function checkAccess(session: any) {
  const allowed = await isMechanicalHeadStrict({ id: session.user.id, systemRole: session.user.role });
  if (!allowed) return { error: 'Only Director or the Mechanical unit head can manage this — not Admin.', status: 403 } as const;
  return { ok: true } as const;
}

export async function PATCH(req: Request, { params }: { params: { id: string; lineId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  const body = await req.json();
  const data: Record<string, any> = {};
  if (body.workerId !== undefined) {
    data.workerId = body.workerId;
    if (body.dayWage === undefined) {
      const worker = await prisma.worker.findUnique({ where: { id: body.workerId }, select: { dailyWage: true } });
      data.dayWage = worker?.dailyWage ?? null;
    }
  }
  if (body.regularHours !== undefined) data.regularHours = body.regularHours === '' || body.regularHours == null ? null : Number(body.regularHours);
  if (body.otHours !== undefined) data.otHours = body.otHours === '' || body.otHours == null ? null : Number(body.otHours);
  if (body.dayWage !== undefined) data.dayWage = body.dayWage === '' || body.dayWage == null ? null : Number(body.dayWage);

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  }

  const updated = await prisma.maintenanceLabourLine.update({
    where: { id: params.lineId },
    data,
    include: { worker: { select: { id: true, name: true, designation: true, dailyWage: true } } },
  });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string; lineId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  await prisma.maintenanceLabourLine.delete({ where: { id: params.lineId } });
  return NextResponse.json({ ok: true });
}
