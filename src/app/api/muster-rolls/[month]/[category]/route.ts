import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isMrCategory, monthRange, musterRollAccess, type Adjustment } from '@/lib/musterRoll';
import { loadMusterRoll } from '@/lib/musterRollData';

type Params = { params: { month: string; category: string } };

async function guard(p: Params['params']) {
  const session = await getServerSession(authOptions);
  if (!session) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  if (!monthRange(p.month) || !isMrCategory(p.category)) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  const access = await musterRollAccess({ id: (session.user as any).id, systemRole: (session.user as any).role });
  if (!access.canView) return { error: NextResponse.json({ error: 'You can’t see Muster Rolls.' }, { status: 403 }) };
  return { access, category: p.category };
}

export async function GET(_req: Request, { params }: Params) {
  const g = await guard(params);
  if ('error' in g) return g.error;
  return NextResponse.json({ ...(await loadMusterRoll(params.month, g.category)), access: g.access });
}

const money = (v: unknown) => {
  if (v === null || v === '' || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
};
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) || null : null);

/**
 * While a draft (HR & Admin head or Admin):
 *   { key, advance?, rental?, remarks? }            — this month's adjustments
 *   { key, accountNumber?, cidNumber?, tpn? }       — saved on the person (Master Data)
 */
export async function PATCH(req: Request, { params }: Params) {
  const g = await guard(params);
  if ('error' in g) return g.error;
  if (!g.access.canEdit) return NextResponse.json({ error: 'Only the HR & Admin head can edit the Muster Roll.' }, { status: 403 });
  const roll = await prisma.musterRoll.findUnique({ where: { month_category: { month: params.month, category: g.category } } });
  if (roll && roll.status !== 'DRAFT') {
    return NextResponse.json({ error: 'This Muster Roll is signed. Send it back to draft to change it.' }, { status: 423 });
  }

  const body = await req.json().catch(() => ({}));
  const key = typeof body.key === 'string' ? body.key : '';
  const m = /^([WD]):(.+)$/.exec(key);
  if (!m) return NextResponse.json({ error: 'Unknown person.' }, { status: 400 });

  if ('accountNumber' in body || 'cidNumber' in body || 'tpn' in body) {
    const data: Record<string, string | null> = {};
    if ('accountNumber' in body) data.accountNumber = text(body.accountNumber, 40);
    if ('cidNumber' in body) data.cidNumber = text(body.cidNumber, 40);
    if ('tpn' in body) data.tpn = text(body.tpn, 40);
    if (m[1] === 'W') await prisma.worker.update({ where: { id: m[2] }, data });
    else await prisma.driverVehicle.update({ where: { id: m[2] }, data });
  }

  if ('advance' in body || 'rental' in body || 'remarks' in body) {
    const adjustments = { ...((roll?.adjustments ?? {}) as Record<string, Adjustment>) };
    const cur = { ...(adjustments[key] ?? {}) };
    if ('advance' in body) {
      const v = money(body.advance);
      if (v === undefined) return NextResponse.json({ error: 'Advance must be a positive number.' }, { status: 400 });
      cur.advance = v;
    }
    if ('rental' in body) {
      const v = money(body.rental);
      if (v === undefined) return NextResponse.json({ error: 'Rental charges must be a positive number.' }, { status: 400 });
      cur.rental = v;
    }
    if ('remarks' in body) cur.remarks = text(body.remarks, 300);
    if (!cur.advance && !cur.rental && !cur.remarks) delete adjustments[key];
    else adjustments[key] = cur;
    await prisma.musterRoll.upsert({
      where: { month_category: { month: params.month, category: g.category } },
      create: { month: params.month, category: g.category, adjustments },
      update: { adjustments },
    });
  }

  return NextResponse.json({ ...(await loadMusterRoll(params.month, g.category)), access: g.access });
}
