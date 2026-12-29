import { prisma } from './prisma';
import { startBatches, syncBatches } from './fifoLedger';

/**
 * Removes requisition lines outright (Store & Procurement head only — callers
 * check). Whatever was already taken off stock when the return was recorded
 * is put back on the item.
 */
export async function deleteRequisitionLines(ids: string[], actor: string) {
  await startBatches(actor);
  const rows = await prisma.workDistributionGroupTool.findMany({
    where: { id: { in: ids } },
    select: { id: true, toolId: true, stockDeducted: true, tool: { select: { quantity: true } } },
  });
  const restore = new Map<string, number>();
  for (const r of rows) if (r.stockDeducted !== 0 && r.tool.quantity != null) restore.set(r.toolId, (restore.get(r.toolId) ?? 0) + r.stockDeducted);
  await prisma.$transaction([
    prisma.workDistributionGroupTool.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } }),
    ...[...restore.entries()].map(([toolId, n]) => prisma.toolEquipment.update({ where: { id: toolId }, data: { quantity: { increment: n } } })),
  ]);
  await syncBatches(rows.map((r) => r.toolId), actor);
  return rows.length;
}
