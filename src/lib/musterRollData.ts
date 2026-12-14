import { prisma } from './prisma';
import { computeMusterRoll, totalsOf, type Adjustment, type MrCategory, type MrRow, type MrStatus, type MrTotals } from './musterRoll';

export type Signer = { id: string; name: string; designation: string | null; hasSignature: boolean; at: string } | null;

export type MusterRollView = {
  month: string;
  category: MrCategory;
  status: MrStatus;
  rows: MrRow[];
  totals: MrTotals;
  prepared: Signer;
  verified: Signer;
  approved: Signer;
  returnNote: string | null;
};

/** One month's MR for a category: frozen figures once prepared, live ones while a draft. */
export async function loadMusterRoll(month: string, category: MrCategory): Promise<MusterRollView> {
  const roll = await prisma.musterRoll.findUnique({ where: { month_category: { month, category } } });
  const status = (roll?.status ?? 'DRAFT') as MrStatus;
  const adjustments = ((roll?.adjustments ?? {}) as Record<string, Adjustment>) || {};
  const frozen = roll?.snapshot as { rows: MrRow[]; totals: MrTotals } | null | undefined;
  const rows = status !== 'DRAFT' && frozen ? frozen.rows : await computeMusterRoll(month, category, adjustments);
  const totals = status !== 'DRAFT' && frozen ? frozen.totals : totalsOf(rows);

  const ids = [roll?.preparedById, roll?.verifiedById, roll?.approvedById].filter((x): x is string => !!x);
  const users = ids.length
    ? await prisma.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, designation: true, signatureMime: true, signatureUrl: true },
      })
    : [];
  const signer = (id: string | null | undefined, at: Date | null | undefined): Signer => {
    const u = id ? users.find((x) => x.id === id) : null;
    return u && at ? { id: u.id, name: u.name, designation: u.designation, hasSignature: !!(u.signatureMime || u.signatureUrl), at: at.toISOString() } : null;
  };
  return {
    month,
    category,
    status,
    rows,
    totals,
    prepared: signer(roll?.preparedById, roll?.preparedAt),
    verified: signer(roll?.verifiedById, roll?.verifiedAt),
    approved: signer(roll?.approvedById, roll?.approvedAt),
    returnNote: roll?.returnNote ?? null,
  };
}
