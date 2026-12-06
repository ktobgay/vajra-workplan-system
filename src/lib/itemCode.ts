import { prisma } from '@/lib/prisma';

/**
 * Item codes for Store & Procurement items — an abbreviation of the item name
 * plus a running number, e.g. "Gypsum Screw" → GS-001, GS-002…, "Hinges" →
 * HIN-001, "Welding electrode" → WE-001. Pure helpers are safe on the client.
 */
export function codePrefix(name: string): string {
  const words = name
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => /[A-Za-z]/.test(w))
    .map((w) => w.replace(/[^A-Za-z]/g, ''));
  if (words.length === 0) return 'ITM';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase().padEnd(3, 'X');
  return words
    .slice(0, 4)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

export function nextCode(prefix: string, existing: Iterable<string | null>): string {
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  let max = 0;
  for (const c of existing) {
    const m = c ? re.exec(c) : null;
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

/** A fresh code for a new item named `name`. */
export async function generateItemCode(name: string): Promise<string> {
  const prefix = codePrefix(name);
  const rows = await prisma.toolEquipment.findMany({ where: { code: { startsWith: `${prefix}-` } }, select: { code: true } });
  return nextCode(prefix, rows.map((r) => r.code));
}

/** Gives every item that has no code yet one (oldest first). Cheap no-op once all have codes. */
export async function ensureItemCodes() {
  const missing = await prisma.toolEquipment.findMany({ where: { code: null }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }], select: { id: true, name: true } });
  if (missing.length === 0) return;
  const all = await prisma.toolEquipment.findMany({ where: { code: { not: null } }, select: { code: true } });
  const codes = all.map((r) => r.code);
  for (const m of missing) {
    const code = nextCode(codePrefix(m.name), codes);
    codes.push(code);
    await prisma.toolEquipment.update({ where: { id: m.id }, data: { code } });
  }
}
