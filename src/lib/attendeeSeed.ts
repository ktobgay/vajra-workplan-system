import { prisma } from '@/lib/prisma';

/**
 * A new day's attendees: everyone active in Management master data, then the
 * workers (Assistants / OJTs) ticked "In work plan attendees". Everyone starts
 * PRESENT.
 */
export async function seedAttendees(workPlanId: string) {
  const [users, workers] = await Promise.all([
    prisma.user.findMany({ where: { active: true, isManagement: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, designation: true } }),
    prisma.worker.findMany({ where: { active: true, inWorkPlanAttendees: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, designation: true } }),
  ]);
  const data = [
    ...users.map((u) => ({ userId: u.id, workerId: null as string | null, name: u.name, designation: u.designation })),
    ...workers.map((w) => ({ userId: null as string | null, workerId: w.id, name: w.name, designation: w.designation })),
  ].map((r, i) => ({ ...r, workPlanId, order: i }));
  if (data.length > 0) await prisma.attendee.createMany({ data });
}
