import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { notStore, storeSession } from '@/lib/storeAccess';

/**
 * Store & Procurement head (or Director) removes a requisition line outright —
 * whatever its status and even if the roster is locked. It disappears from the
 * Requisitions list and the Issued Register, and any quantity already taken off
 * stock on return is put back.
 */
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();

  const row = await prisma.workDistributionGroupTool.findUnique({
    where: { id: params.id },
    select: { id: true, toolId: true, stockDeducted: true, tool: { select: { quantity: true } } },
  });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  await prisma.$transaction([
    prisma.workDistributionGroupTool.delete({ where: { id: row.id } }),
    ...(row.stockDeducted !== 0 && row.tool.quantity != null
      ? [prisma.toolEquipment.update({ where: { id: row.toolId }, data: { quantity: { increment: row.stockDeducted } } })]
      : []),
  ]);
  return NextResponse.json({ ok: true, restored: row.stockDeducted });
}
