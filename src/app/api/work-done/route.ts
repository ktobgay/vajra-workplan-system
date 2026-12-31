import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { projectRecord, toCheckCount, workDoneSession } from '@/lib/workDone';

/**
 * Work Done (VCSC-2).
 * ?access=1     whether this person has it, and how many measurements wait for their check
 * ?projectId=   one project's BOQ, Rate Analysis and measurements
 * (nothing)     the projects to pick from
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const s = await workDoneSession();
  if (q.get('access')) {
    if (s.error) return s.error.status === 403 ? NextResponse.json({ allowed: false, manage: false, toCheck: 0 }) : s.error;
    return NextResponse.json({ allowed: true, manage: s.manage, toCheck: await toCheckCount(s.user, s.manage) });
  }
  if (s.error) return s.error;
  const projectId = q.get('projectId');
  if (projectId) {
    const record = await projectRecord(projectId, s.user, s.manage);
    return record ? NextResponse.json({ ...record, manage: s.manage }) : NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }
  const projects = await prisma.project.findMany({ orderBy: [{ order: 'asc' }, { createdAt: 'asc' }], select: { id: true, name: true, active: true, _count: { select: { boqItems: true } } } });
  return NextResponse.json({ manage: s.manage, projects: projects.filter((p) => p.active || p._count.boqItems > 0).map((p) => ({ id: p.id, name: p.name, items: p._count.boqItems })) });
}
