import { prisma } from '@/lib/prisma';
import { generateItemCode } from '@/lib/itemCode';
import { itemKey } from '@/lib/storeStock';

export type ReceiptLineInput = {
  toolId?: string | null;
  itemName: string;
  specification?: string | null;
  quantity: number;
  unit?: string | null;
  rate?: number | null;
};

/**
 * Puts received items into stock: an item already in Master Data (picked, or
 * same store + name + specification) gets the quantity added; anything new is
 * created in `orgNodeId`'s store with its own item code. Returns the toolId
 * each line ended up on.
 */
export async function addReceivedToStock(lines: ReceiptLineInput[], orgNodeId: string | null): Promise<(string | null)[]> {
  const ids: (string | null)[] = [];
  const storeItems = await prisma.toolEquipment.findMany({ where: { orgNodeId } });
  const byKey = new Map(storeItems.map((t) => [itemKey(t.name, t.specification), t.id]));
  let order = await prisma.toolEquipment.count();
  for (const l of lines) {
    let id = l.toolId || byKey.get(itemKey(l.itemName, l.specification)) || null;
    if (id) {
      const cur = await prisma.toolEquipment.findUnique({ where: { id }, select: { quantity: true } });
      if (!cur) id = null;
      else
        await prisma.toolEquipment.update({
          where: { id },
          data: {
            active: true,
            quantity: (cur.quantity ?? 0) + l.quantity,
            ...(l.rate != null ? { rate: l.rate } : {}),
            ...(l.unit ? { unit: l.unit } : {}),
          },
        });
    }
    if (!id) {
      const created = await prisma.toolEquipment.create({
        data: {
          code: await generateItemCode(l.itemName),
          name: l.itemName.trim(),
          specification: l.specification?.trim() || null,
          quantity: l.quantity,
          unit: l.unit || null,
          rate: l.rate ?? null,
          orgNodeId,
          order: order++,
        },
      });
      id = created.id;
      byKey.set(itemKey(l.itemName, l.specification), id);
    }
    ids.push(id);
  }
  return ids;
}

/** Takes a deleted receipt's quantities back out of stock (never below 0). */
export async function removeReceivedFromStock(lines: { toolId: string | null; quantity: number }[]) {
  for (const l of lines) {
    if (!l.toolId) continue;
    const cur = await prisma.toolEquipment.findUnique({ where: { id: l.toolId }, select: { quantity: true } });
    if (!cur || cur.quantity == null) continue;
    await prisma.toolEquipment.update({ where: { id: l.toolId }, data: { quantity: Math.max(0, cur.quantity - l.quantity) } });
  }
}

export function parseLines(raw: unknown): { lines: ReceiptLineInput[]; error?: string } {
  if (raw == null) return { lines: [] };
  if (!Array.isArray(raw)) return { lines: [], error: 'lines must be a list' };
  const lines: ReceiptLineInput[] = [];
  for (const [i, l] of raw.entries()) {
    const itemName = String(l?.itemName ?? '').trim();
    if (!itemName) continue;
    const quantity = Number(l.quantity);
    if (!(quantity > 0)) return { lines: [], error: `Line ${i + 1}: quantity must be more than 0.` };
    const rate = l.rate === '' || l.rate == null ? null : Number(l.rate);
    if (rate != null && !(rate >= 0)) return { lines: [], error: `Line ${i + 1}: rate must be 0 or more.` };
    lines.push({
      toolId: l.toolId || null,
      itemName,
      specification: l.specification ? String(l.specification).trim() || null : null,
      quantity,
      unit: l.unit ? String(l.unit).trim() || null : null,
      rate,
    });
  }
  return { lines };
}
