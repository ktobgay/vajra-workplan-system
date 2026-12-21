import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await prisma.manpowerType.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const role = (session.user as any).role;
  if (!(await can(session?.user as any, 'masterWorkers', isAdminOrDirectorRole(role)))) {
    return NextResponse.json({ error: 'Only Admin or Director can manage Master Data.' }, { status: 403 });
  }

  const body = await req.json();
  const data: Record<string, any> = {};
  for (const key of ['label', 'active'] as const) if (body[key] !== undefined) data[key] = body[key];
  // `set` replaces the full scope list wholesale — the UI always sends the
  // complete set of selected org nodes, not a diff.
  if (body.orgNodeIds !== undefined) {
    data.orgNodes = { set: (Array.isArray(body.orgNodeIds) ? body.orgNodeIds : []).map((id: string) => ({ id })) };
  }

  const updated = await prisma.manpowerType.update({
    where: { id: params.id },
    data,
    include: { orgNodes: { select: { id: true, name: true } } },
  });

  // Renaming a label is meant to rename it everywhere it was picked from,
  // not just going forward — Worker.designation and Agenda 2's manpowerLines
  // are both plain text snapshots (no real foreign key), so a rename here
  // silently went stale everywhere it had already been picked. Cascade the
  // rename to both, matched by exact old text so anything hand-edited away
  // from the picker's format is safely left alone.
  if (data.label !== undefined && data.label !== row.label) {
    const oldLabel = row.label;
    const newLabel = data.label as string;

    await prisma.worker.updateMany({
      where: { designation: oldLabel },
      data: { designation: newLabel },
    });

    // Only rewrite still-editable (DRAFT) plans — a Published plan is a
    // locked, finalized record and shouldn't be silently rewritten.
    const escaped = oldLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lineRe = new RegExp(`^${escaped}\\s*\\((\\d+)\\)$`);
    const renameLines = (lines: string[]) => {
      let changed = false;
      const next = lines.map((line) => {
        const m = lineRe.exec(line.trim());
        if (!m) return line;
        changed = true;
        return `${newLabel} (${m[1]})`;
      });
      return changed ? next : null;
    };
    const candidateEntries = await prisma.sectionEntry.findMany({
      where: { workPlan: { status: 'DRAFT' } },
      select: { id: true, manpowerLines: true, items: { select: { id: true, manpowerLines: true } } },
    });
    for (const entry of candidateEntries) {
      const nextLines = renameLines(entry.manpowerLines);
      if (nextLines) await prisma.sectionEntry.update({ where: { id: entry.id }, data: { manpowerLines: nextLines } });
      // The per-work-item lines the entry-level list is flattened from.
      for (const item of entry.items) {
        const nextItemLines = renameLines(item.manpowerLines);
        if (nextItemLines) await prisma.sectionEntryItem.update({ where: { id: item.id }, data: { manpowerLines: nextItemLines } });
      }
    }
  }

  return NextResponse.json(updated);
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await prisma.manpowerType.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const role = (session.user as any).role;
  if (!(await can(session?.user as any, 'masterWorkers', isAdminOrDirectorRole(role)))) {
    return NextResponse.json({ error: 'Only Admin or Director can manage Master Data.' }, { status: 403 });
  }

  await prisma.manpowerType.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
