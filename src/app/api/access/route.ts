import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { FEATURES, featureByKey } from '@/lib/features';
import { normalAccess } from '@/lib/accessNormally';

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Access Control is for Admin accounts only, checked against the database. */
async function admin() {
  const session = await getServerSession(authOptions);
  const id = (session?.user as any)?.id as string | undefined;
  if (!id) return null;
  const me = await prisma.user.findUnique({ where: { id }, select: { id: true, systemRole: true, active: true } });
  return me?.active && me.systemRole === 'ADMIN' ? me : null;
}

/** No userId: everyone, with how many settings each has. With userId: that person's features. */
export async function GET(req: Request) {
  if (!(await admin())) return fail('Only Admin can open Access Control.', 403);
  const userId = new URL(req.url).searchParams.get('userId');

  if (!userId) {
    const users = await prisma.user.findMany({
      where: { email: { not: null } }, // logins only
      select: { id: true, name: true, eid: true, email: true, designation: true, systemRole: true, active: true, _count: { select: { accessOverrides: true } } },
      orderBy: { name: 'asc' },
    });
    return NextResponse.json(users.map(({ _count, ...u }) => ({ ...u, settings: _count.accessOverrides })));
  }

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, systemRole: true } });
  if (!user) return fail('That user no longer exists.', 404);
  const [normally, rows] = await Promise.all([
    normalAccess(user),
    prisma.userAccess.findMany({ where: { userId }, include: { user: false } }),
  ]);
  const setBy = new Map(rows.map((r) => [r.feature, r]));
  const editorIds = Array.from(new Set(rows.map((r) => r.updatedById).filter((x): x is string => !!x)));
  const editors = new Map((await prisma.user.findMany({ where: { id: { in: editorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));

  return NextResponse.json({
    user,
    features: FEATURES.filter((f) => !f.site || f.site === currentSite()).map((f) => {
      const row = setBy.get(f.key);
      return {
        key: f.key,
        normally: normally[f.key] ?? false,
        setting: row ? (row.allow ? 'allow' : 'block') : 'normal',
        changedBy: row?.updatedById ? editors.get(row.updatedById) ?? null : null,
        changedAt: row?.updatedAt ?? null,
      };
    }),
  });
}

/** Set one feature for one person: allow, block, or normal (remove the setting). */
export async function PUT(req: Request) {
  const me = await admin();
  if (!me) return fail('Only Admin can change access.', 403);
  const { userId, feature, setting } = await req.json().catch(() => ({}));
  if (typeof userId !== 'string' || typeof feature !== 'string' || !featureByKey.has(feature)) return fail('Unknown user or feature.', 400);
  if (!['allow', 'block', 'normal'].includes(setting)) return fail('Choose Normal, Allow or Block.', 400);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) return fail('That user no longer exists.', 404);

  if (setting === 'normal') {
    await prisma.userAccess.deleteMany({ where: { userId, feature } });
  } else {
    const allow = setting === 'allow';
    await prisma.userAccess.upsert({
      where: { userId_feature: { userId, feature } },
      create: { userId, feature, allow, updatedById: me.id },
      update: { allow, updatedById: me.id },
    });
  }
  return NextResponse.json({ ok: true });
}
