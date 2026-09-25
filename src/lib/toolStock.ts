import { prisma } from './prisma';
import { claimedQuantity } from './toolRequisition';

/** Stock currently claimed per toolId by open (not yet returned) requisitions. */
export async function getClaimedQuantities(opts: { toolId?: string; excludeRowId?: string } = {}): Promise<Map<string, number>> {
  const rows = await prisma.workDistributionGroupTool.findMany({
    where: {
      returned: false,
      ...(opts.toolId ? { toolId: opts.toolId } : {}),
      ...(opts.excludeRowId ? { id: { not: opts.excludeRowId } } : {}),
    },
    select: { toolId: true, quantityRequested: true, issued: true, quantityIssued: true, returned: true, quantityReturned: true },
  });
  const byTool = new Map<string, number>();
  for (const r of rows) byTool.set(r.toolId, (byTool.get(r.toolId) ?? 0) + claimedQuantity(r));
  return byTool;
}
