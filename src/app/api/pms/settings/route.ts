import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { normalizePmsConfig } from '@/lib/pms';
import { loadPmsConfig, pmsAccessFor } from '@/lib/pmsServer';

/** Save the rating scale, criteria and unit assessors (PMS managers only). */
export async function PUT(req: Request) {
  const session = await getServerSession(authOptions);
  const u = session?.user as { id?: string; role?: string; name?: string } | undefined;
  if (!u?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const access = await pmsAccessFor({ id: u.id, role: u.role }, await loadPmsConfig());
  if (!access.isManager) return NextResponse.json({ error: 'Only Admin and Director can change PMS settings.' }, { status: 403 });

  const body = await req.json().catch(() => null);
  const next = normalizePmsConfig(body);
  if (!next.belowCriteria.length || !next.aboveCriteria.length) return NextResponse.json({ error: 'Each level needs at least one criterion.' }, { status: 400 });
  for (const list of [next.belowCriteria, next.aboveCriteria]) {
    const ids = new Set<string>();
    for (const c of list) {
      if (ids.has(c.id)) return NextResponse.json({ error: `Two criteria share the id "${c.id}".` }, { status: 400 });
      ids.add(c.id);
    }
  }

  // Keep only real units and active users.
  const [nodes, users] = await Promise.all([
    prisma.orgNode.findMany({ select: { id: true } }),
    prisma.user.findMany({ where: { active: true }, select: { id: true } }),
  ]);
  const nodeIds = new Set(nodes.map((n) => n.id));
  const userIds = new Set(users.map((x) => x.id));
  const unitAssessors: Record<string, string[]> = {};
  for (const [unit, ids] of Object.entries(next.unitAssessors)) {
    const clean = ids.filter((id) => userIds.has(id));
    if (nodeIds.has(unit) && clean.length) unitAssessors[unit] = clean;
  }
  const value = { ...next, unitAssessors };
  await prisma.pmsSetting.upsert({
    where: { id: 'main' },
    create: { id: 'main', value, updatedBy: u.name ?? null },
    update: { value, updatedBy: u.name ?? null },
  });
  return NextResponse.json({ ok: true, config: value });
}
