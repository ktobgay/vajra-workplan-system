import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getClaimedQuantities } from '@/lib/toolStock';
import { stockLevel } from '@/lib/storeStock';
import { notSafetyItems } from '@/lib/safetyStore';
import { notStore, storeSession } from '@/lib/storeAccess';

/** Store & Procurement head's alerts: items out of stock / at or below minimum, and what's waiting on them. */
export async function GET() {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();

  const [items, claimed, awaitingIssue, pendingMaterialRequests] = await Promise.all([
    prisma.toolEquipment.findMany({
      where: { active: true, quantity: { not: null }, AND: [await notSafetyItems()] },
      select: { id: true, code: true, name: true, specification: true, unit: true, quantity: true, minStock: true, orgNode: { select: { name: true } } },
      orderBy: { name: 'asc' },
    }),
    getClaimedQuantities(),
    prisma.workDistributionGroupTool.count({ where: { issued: false, returned: false } }),
    prisma.materialRequest.count({ where: { status: 'PENDING' } }),
  ]);

  const flagged = items
    .map((i) => {
      const checkedOutCount = claimed.get(i.id) ?? 0;
      return { ...i, checkedOutCount, available: (i.quantity ?? 0) - checkedOutCount, level: stockLevel({ ...i, checkedOutCount }) };
    })
    .filter((i) => i.level === 'OUT' || i.level === 'LOW')
    .sort((a, b) => (a.level === b.level ? a.available - b.available : a.level === 'OUT' ? -1 : 1));

  return NextResponse.json({
    outOfStock: flagged.filter((i) => i.level === 'OUT'),
    lowStock: flagged.filter((i) => i.level === 'LOW'),
    awaitingIssue,
    pendingMaterialRequests,
    total: flagged.length + awaitingIssue + pendingMaterialRequests,
  });
}
