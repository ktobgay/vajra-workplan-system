import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStoreProcurementHead } from '@/lib/org';

async function checkAccess(session: any, distId: string) {
  const role = session.user.role;
  const userId = session.user.id;
  const isAllowed = await isStoreProcurementHead({ id: userId, systemRole: role });
  if (!isAllowed) {
    return {
      error: 'Only Admin/Director or the Store & Procurement Section head can edit Capital Expenditure - Material.',
      status: 403,
    } as const;
  }

  const dist = await prisma.workDistribution.findUnique({ where: { id: distId } });
  if (!dist) return { error: 'Not found', status: 404 } as const;
  if (dist.status === 'PUBLISHED') {
    return { error: 'Roster is published and locked. Ask Admin/Director to reopen it.', status: 423 } as const;
  }
  return { ok: true } as const;
}

export async function PATCH(req: Request, { params }: { params: { id: string; costId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session, params.id);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  const body = await req.json();
  const data: Record<string, any> = {};
  if (body.location !== undefined) {
    if (!body.location.trim()) return NextResponse.json({ error: 'location is required' }, { status: 400 });
    data.location = body.location.trim();
  }
  if (body.amount !== undefined) {
    if (body.amount === '' || isNaN(Number(body.amount))) return NextResponse.json({ error: 'amount is required' }, { status: 400 });
    data.amount = Number(body.amount);
  }
  if (body.materialReturned !== undefined) {
    data.materialReturned = body.materialReturned === '' || body.materialReturned === null ? 0 : Number(body.materialReturned);
  }
  if (body.remarks !== undefined) data.remarks = body.remarks && body.remarks.trim() ? body.remarks.trim() : null;

  const updated = await prisma.capitalExpenditureMaterial.update({
    where: { id: params.costId },
    data,
    include: { createdBy: { select: { id: true, name: true } } },
  });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string; costId: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const access = await checkAccess(session, params.id);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });

  await prisma.capitalExpenditureMaterial.delete({ where: { id: params.costId } });
  return NextResponse.json({ ok: true });
}
