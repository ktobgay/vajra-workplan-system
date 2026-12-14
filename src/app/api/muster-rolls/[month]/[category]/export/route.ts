import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { siteLabel } from '@/lib/sites';
import { isMrCategory, monthLabel, monthRange, musterRollAccess, MR_CATEGORIES } from '@/lib/musterRoll';
import { loadMusterRoll } from '@/lib/musterRollData';
import { musterRollWorkbook } from '@/lib/musterRollExport';
import { userSignature } from '@/lib/signature';

export async function GET(_req: Request, { params }: { params: { month: string; category: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!monthRange(params.month) || !isMrCategory(params.category)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const access = await musterRollAccess({ id: (session.user as any).id, systemRole: (session.user as any).role });
  if (!access.canView) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const mr = await loadMusterRoll(params.month, params.category);
  const sig = async (s: typeof mr.prepared) => {
    if (!s) return null;
    const x = await userSignature(s.id);
    return x && (x.mime === 'image/png' || x.mime === 'image/jpeg') ? { data: x.data, ext: x.ext } : null;
  };
  const [prepared, verified, approved, brand] = await Promise.all([sig(mr.prepared), sig(mr.verified), sig(mr.approved), prisma.brandSettings.findUnique({ where: { id: 1 } })]);
  const site = currentSite();
  const wb = await musterRollWorkbook(mr, {
    companyName: brand?.companyName ?? 'Vajra',
    siteLabel: siteLabel(site),
    siteKey: site,
    signatures: { prepared, verified, approved },
  });
  const buf = await wb.xlsx.writeBuffer();
  const short = MR_CATEGORIES.find((c) => c.key === params.category)!.short.replace(/\W+/g, '-');
  const file = `Muster-Roll-${short}-${monthLabel(params.month).replace(' ', '-')}.xlsx`;
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${file}"`,
    },
  });
}
