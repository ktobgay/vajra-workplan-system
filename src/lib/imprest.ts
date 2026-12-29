import type { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { can } from '@/lib/access';
import { currentSite, prisma } from '@/lib/prisma';
import { emptyLedger, type ImprestDefaults, type ImprestLedgerData } from '@/lib/imprestTypes';

/**
 * Accounts & Imprest: a monthly cash ledger with the bills behind each entry,
 * and office requisition forms. The ledger is one record per site; bills are
 * in their own table (ImprestBill).
 */
const KEY = 'accounts_imprest_ledger';
const LOCK = 7261002;

/** Every accounts API starts here — the middleware alone doesn't check sign-in. */
export async function accountsSession() {
  const session = await getServerSession(authOptions);
  if (!session) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const;
  const u = session.user as { id: string; role?: string; name?: string | null };
  if (!(await can(u, 'accountsImprest', u.role === 'ADMIN'))) {
    return { error: NextResponse.json({ error: 'You do not have access to Accounts & Imprest.' }, { status: 403 }) } as const;
  }
  return { user: { id: u.id, name: u.name || 'Accounts' } } as const;
}

export function imprestDefaults(): ImprestDefaults {
  const n = currentSite() === 'vcsc1' ? 1 : 2;
  return {
    projectName: `Vajra Construction and Service Center -${n}`,
    formCode: `VIPL_VCSC-${n}_FSS_FRM_ImprestStatementForm`,
    section: `VCSC ${n}`,
  };
}

async function read(db: Prisma.TransactionClient): Promise<ImprestLedgerData> {
  const row = await db.systemSetting.findUnique({ where: { key: KEY } });
  return { ...emptyLedger(), ...((row?.value ?? {}) as Partial<ImprestLedgerData>) };
}

export const readImprest = () => read(prisma as unknown as Prisma.TransactionClient);

/** Changes the ledger, one person at a time, so two people saving at once both count. */
export async function changeImprest<T>(by: string, fn: (ledger: ImprestLedgerData, tx: Prisma.TransactionClient) => Promise<T> | T) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK}::bigint)`;
      const ledger = await read(tx);
      const had = billIds(ledger);
      const result = await fn(ledger, tx);
      const value = ledger as unknown as Prisma.InputJsonValue;
      await tx.systemSetting.upsert({ where: { key: KEY }, update: { value, updatedBy: by }, create: { key: KEY, value, updatedBy: by } });
      // Bills taken off an entry, and ones uploaded for an entry that was never saved.
      const keep = [...billIds(ledger)];
      const dropped = [...had].filter((id) => !keep.includes(id));
      await tx.imprestBill.deleteMany({ where: { id: { notIn: keep }, OR: [{ id: { in: dropped } }, { createdAt: { lt: new Date(Date.now() - 24 * 3600_000) } }] } });
      return { ledger, result };
    },
    { maxWait: 15_000, timeout: 30_000 }
  );
}

const BILL_URL = /^\/api\/accounts\/bill-file\/([a-z0-9]+)\.(jpg|pdf)$/;
export const billIdOf = (url: unknown) => (typeof url === 'string' ? BILL_URL.exec(url)?.[1] ?? null : null);
const billIds = (l: ImprestLedgerData) => new Set(l.entries.map((e) => billIdOf(e.billUrl)).filter((x): x is string => !!x));

/** Width and height of a JPEG, or null if it isn't one. */
export function jpegSize(b: Uint8Array): { w: number; h: number; colours: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) {
      i++;
      continue;
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], colours: b[i + 9] };
    }
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

/** A one-page PDF (A4 width) holding the photo as it is — no quality lost. */
export function jpegToPdf(jpeg: Buffer): Buffer | null {
  const size = jpegSize(jpeg);
  if (!size || !size.w || !size.h) return null;
  const margin = 12;
  const pageW = size.w > size.h ? 841.89 : 595.28;
  const w = pageW - margin * 2;
  const h = (w * size.h) / size.w;
  const content = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${margin} ${margin} cm /Im0 Do Q`;
  const space = size.colours === 1 ? '/DeviceGray' : '/DeviceRGB';
  const objects: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${(h + margin * 2).toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`),
    Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${size.w} /Height ${size.h} /ColorSpace ${space} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
      jpeg,
      Buffer.from('\nendstream'),
    ]),
    Buffer.from(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`),
  ];
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')];
  const at: number[] = [];
  let pos = parts[0].length;
  objects.forEach((o, i) => {
    const whole = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]);
    at.push(pos);
    pos += whole.length;
    parts.push(whole);
  });
  parts.push(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`
    )
  );
  return Buffer.concat(parts);
}
