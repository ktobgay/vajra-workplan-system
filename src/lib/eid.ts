import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

// Employee IDs (EID).
//
// Users, Technicians and Drivers already have company EIDs, which are typed in
// by hand in Master Data. MSW, Foreign Workers, Assistants and OJTs get one
// generated here: <category>-<designation>-<number>, e.g. MSW-CAR-001.
// The number counts per category + designation. When a worker's category or
// designation changes, they get a new EID.

export const AUTO_EID_CATEGORIES = {
  MSW: 'MSW',
  FOREIGN: 'FW',
  ASSISTANT: 'AST',
  OJT: 'OJT',
} as const;
type AutoCategory = keyof typeof AUTO_EID_CATEGORIES;

export const isAutoEidCategory = (c: string | null | undefined): c is AutoCategory => !!c && c in AUTO_EID_CATEGORIES;

// Words that describe the category rather than the trade, so "MSW (Carpenter)"
// gives CAR and plain "MSW" gives GEN (general).
const CATEGORY_WORDS = new Set(['MSW', 'OJT', 'FOREIGN', 'FW', 'ASSISTANT', 'ASST', 'WORKER', 'WORKERS', 'TRAINEE']);

export function designationCode(designation: string): string {
  const words = (designation || '')
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((w) => w && !CATEGORY_WORDS.has(w));
  const letters = words.join('');
  return letters.length > 0 ? letters.slice(0, 3) : 'GEN';
}

export const eidPrefix = (category: AutoCategory, designation: string) => `${AUTO_EID_CATEGORIES[category]}-${designationCode(designation)}-`;

/** True for an EID this system generated (so it may be replaced when the category/designation changes). */
export const isGeneratedEid = (eid: string | null | undefined) => !!eid && /^(MSW|FW|AST|OJT)-[A-Z]{3}-\d{3,}$/.test(eid);

/** Clean up a hand-typed EID: trimmed, at most 40 characters, empty → null. */
export const cleanEid = (v: unknown): string | null => (typeof v === 'string' ? v.trim().slice(0, 40) || null : null);

type Tx = Prisma.TransactionClient | typeof prisma;
type Owner = { kind: 'USER' | 'WORKER' | 'DRIVER'; id?: string };

// EIDs are kept unique by the app, across users, workers and drivers (the
// database has no unique index on them: adding one would need a data-loss
// flag on deploy).
async function eidOwners(eid: string) {
  const [u, w, d] = await Promise.all([
    prisma.user.findMany({ where: { eid }, select: { id: true } }),
    prisma.worker.findMany({ where: { eid }, select: { id: true } }),
    prisma.driverVehicle.findMany({ where: { eid }, select: { id: true } }),
  ]);
  return [...u.map((r) => ({ kind: 'USER', id: r.id })), ...w.map((r) => ({ kind: 'WORKER', id: r.id })), ...d.map((r) => ({ kind: 'DRIVER', id: r.id }))];
}

/** Error message if this EID already belongs to someone other than `self`, else null. */
export async function eidInUse(eid: string | null | undefined, self: Owner): Promise<string | null> {
  if (!eid) return null;
  const others = (await eidOwners(eid)).filter((o) => !(o.kind === self.kind && o.id === self.id));
  return others.length > 0 ? `EID ${eid} is already used by someone else.` : null;
}

async function nextEid(db: Tx, prefix: string): Promise<string> {
  const taken = await db.worker.findMany({ where: { eid: { startsWith: prefix } }, select: { eid: true } });
  // Hand-typed EIDs elsewhere could use the same pattern.
  const typed = await Promise.all([
    db.user.findMany({ where: { eid: { startsWith: prefix } }, select: { eid: true } }),
    db.driverVehicle.findMany({ where: { eid: { startsWith: prefix } }, select: { eid: true } }),
  ]);
  taken.push(...typed.flat());
  let max = 0;
  for (const t of taken) {
    const n = Number(t.eid!.slice(prefix.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return prefix + String(max + 1).padStart(3, '0');
}

/**
 * Give a worker a generated EID (or clear a generated one that no longer fits).
 * Returns the EID it ended up with. Retries if two saves race for the same number.
 */
export async function assignWorkerEid(workerId: string): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const w = await prisma.worker.findUnique({ where: { id: workerId }, select: { eid: true, category: true, designation: true } });
    if (!w) return null;
    if (!isAutoEidCategory(w.category)) {
      // Moved to Technician (or no category): their real EID is typed in by hand.
      if (isGeneratedEid(w.eid)) await prisma.worker.update({ where: { id: workerId }, data: { eid: null } });
      return isGeneratedEid(w.eid) ? null : w.eid;
    }
    const prefix = eidPrefix(w.category, w.designation);
    if (w.eid && w.eid.startsWith(prefix)) return w.eid; // already matches
    const eid = await nextEid(prisma, prefix);
    await prisma.worker.update({ where: { id: workerId }, data: { eid } });
    // Another save may have picked the same number at the same moment: the
    // later one (by id order) steps aside and takes the next number.
    const owners = await eidOwners(eid);
    if (owners.length === 1) return eid;
    const keeper = owners.map((o) => o.id).sort()[0];
    if (keeper === workerId) return eid;
    await prisma.worker.update({ where: { id: workerId }, data: { eid: null } });
  }
  throw new Error('Could not assign an EID — please try again.');
}

let backfill: Promise<void> | null = null;

/**
 * Generate EIDs for MSW / Foreign / Assistant / OJT workers who don't have one
 * yet (existing workers from before EIDs, and anyone missed). Cheap when there
 * is nothing to do; runs once at a time per server.
 */
export function ensureWorkerEids(): Promise<void> {
  if (!backfill) {
    backfill = (async () => {
      const missing = await prisma.worker.findMany({
        where: { eid: null, category: { in: Object.keys(AUTO_EID_CATEGORIES) as AutoCategory[] } },
        orderBy: [{ createdAt: 'asc' }, { order: 'asc' }],
        select: { id: true },
      });
      for (const m of missing) await assignWorkerEid(m.id);
    })().finally(() => {
      backfill = null;
    });
  }
  return backfill;
}

/** Friendly message for a duplicate hand-typed EID. */
export function duplicateEidError(e: unknown): string | null {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    const target = String((e.meta as any)?.target ?? '');
    if (target.includes('eid')) return 'That EID is already used by someone else.';
  }
  return null;
}
