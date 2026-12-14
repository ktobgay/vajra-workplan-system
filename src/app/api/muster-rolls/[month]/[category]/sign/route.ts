import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { computeMusterRoll, isMrCategory, monthRange, musterRollAccess, totalsOf, type Adjustment } from '@/lib/musterRoll';
import { loadMusterRoll } from '@/lib/musterRollData';

const CLEARED = {
  status: 'DRAFT',
  snapshot: Prisma.DbNull,
  preparedById: null,
  preparedAt: null,
  verifiedById: null,
  verifiedAt: null,
  approvedById: null,
  approvedAt: null,
};

/**
 * Body { action, note? }:
 *   prepare  — HR & Admin head signs "Prepared by"; figures are frozen
 *   verify   — Project Engineer head signs "Verified by"
 *   approve  — Director signs "Approved for payment by"
 *   return   — verifier/Director sends it back to draft (signatures cleared), with a note
 *   withdraw — HR & Admin head takes back a prepared (not yet approved) MR
 *   reopen   — Director reopens an approved MR
 */
export async function POST(req: Request, { params }: { params: { month: string; category: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!monthRange(params.month) || !isMrCategory(params.category)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const category = params.category;
  const userId = (session.user as any).id as string;
  const access = await musterRollAccess({ id: userId, systemRole: (session.user as any).role });
  const { action, note } = await req.json().catch(() => ({}));

  const where = { month_category: { month: params.month, category } };
  const roll = await prisma.musterRoll.findUnique({ where });
  const status = roll?.status ?? 'DRAFT';
  const now = new Date();
  const deny = (msg: string, code = 403) => NextResponse.json({ error: msg }, { status: code });

  if (action === 'prepare') {
    if (!access.canPrepare) return deny('Only the HR & Admin head can sign as Prepared by.');
    if (status !== 'DRAFT') return deny('Already prepared.', 409);
    const rows = await computeMusterRoll(params.month, category, (roll?.adjustments ?? {}) as Record<string, Adjustment>);
    const snapshot = { rows, totals: totalsOf(rows) } as any;
    await prisma.musterRoll.upsert({
      where,
      create: { month: params.month, category, status: 'PREPARED', snapshot, preparedById: userId, preparedAt: now },
      update: { status: 'PREPARED', snapshot, preparedById: userId, preparedAt: now, returnNote: null },
    });
  } else if (action === 'verify') {
    if (!access.canVerify) return deny('Only the Project Engineer head can sign as Verified by.');
    if (status !== 'PREPARED') return deny('It must be prepared first.', 409);
    await prisma.musterRoll.update({ where, data: { status: 'VERIFIED', verifiedById: userId, verifiedAt: now } });
  } else if (action === 'approve') {
    if (!access.canApprove) return deny('Only the Director can approve for payment.');
    if (status !== 'VERIFIED') return deny('It must be verified first.', 409);
    await prisma.musterRoll.update({ where, data: { status: 'APPROVED', approvedById: userId, approvedAt: now } });
  } else if (action === 'return') {
    const allowed = (status === 'PREPARED' && (access.canVerify || access.canApprove)) || (status === 'VERIFIED' && (access.canApprove || access.canVerify));
    if (!allowed) return deny('You can’t send this back.');
    const who = (session.user as any).name || 'Someone';
    await prisma.musterRoll.update({ where, data: { ...CLEARED, returnNote: `${who}: ${typeof note === 'string' && note.trim() ? note.trim().slice(0, 300) : 'sent back for changes'}` } });
  } else if (action === 'withdraw') {
    if (!access.canPrepare) return deny('Only the HR & Admin head can withdraw it.');
    if (status !== 'PREPARED' && status !== 'VERIFIED') return deny('Only a prepared or verified Muster Roll can be withdrawn.', 409);
    await prisma.musterRoll.update({ where, data: { ...CLEARED, returnNote: null } });
  } else if (action === 'reopen') {
    if (!access.canApprove) return deny('Only the Director can reopen an approved Muster Roll.');
    if (status !== 'APPROVED') return deny('It isn’t approved.', 409);
    await prisma.musterRoll.update({ where, data: { ...CLEARED, returnNote: `${(session.user as any).name || 'Director'}: reopened after approval` } });
  } else {
    return deny('Unknown action.', 400);
  }
  return NextResponse.json({ ...(await loadMusterRoll(params.month, category)), access });
}
