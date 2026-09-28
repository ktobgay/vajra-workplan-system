import { prisma } from './prisma';
import { currentAttendeeStatus } from './attendance';

/** A Work Plan shaped for the PDF export, or null if it doesn't exist. */
export async function getWorkPlanForPdf(id: string) {
  const plan = await prisma.workPlan.findUnique({
    where: { id },
    include: {
      sods: { include: { user: true } },
      attendees: { orderBy: { order: 'asc' }, include: { user: { select: { name: true, designation: true } } } },
      entries: {
        orderBy: { order: 'asc' },
        include: {
          orgNode: true,
          linkedTopic: true,
          manpowerRequisitions: { orderBy: { order: 'asc' }, include: { targetOrgNode: { select: { name: true } } } },
          items: { orderBy: { order: 'asc' }, select: { text: true, manpowerLines: true } },
        },
      },
    },
  });
  if (!plan) return null;

  return {
    ...plan,
    // Only people actually at the meeting print as attendees — anyone marked
    // Absent, Leave or On Tour is left off. Same live-derive as the on-screen
    // view: a linked attendee shows their current name/designation.
    attendees: plan.attendees
      .filter((a) => currentAttendeeStatus(a.status) === 'PRESENT')
      .map((a) => ({ ...a, name: a.user?.name ?? a.name, designation: a.user?.designation ?? a.designation })),
    // Agenda 2's topic is always the linked Topic's current name.
    entries: plan.entries.map((e) => ({ ...e, topic: e.linkedTopic?.name ?? e.topic })),
  };
}
