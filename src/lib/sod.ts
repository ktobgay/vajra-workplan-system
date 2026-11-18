import { prisma } from '@/lib/prisma';

const DAY_MS = 24 * 60 * 60 * 1000;
const SLOTS = 6; // Monday..Saturday

function startOfDayUTC(d: Date) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function mondayOfWeek(d: Date) {
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() + diff);
  return startOfDayUTC(monday);
}

/** 0=Monday .. 5=Saturday for the given date; Sunday uses Monday's slot (0). */
function slotForDate(d: Date): number {
  const day = d.getUTCDay(); // 0=Sun
  const effective = day === 0 ? 1 : day;
  return effective - 1;
}

const WEEKDAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Ensures the 6 fixed weekday slots (order 0..5) exist, creating any missing ones. */
export async function ensureSodGroups() {
  const existing = await prisma.sodGroup.findMany({ select: { order: true } });
  const existingOrders = new Set(existing.map((g) => g.order));
  for (let order = 0; order < SLOTS; order++) {
    if (!existingOrders.has(order)) {
      await prisma.sodGroup.create({ data: { order, label: WEEKDAY_LABELS[order] } });
    }
  }
}

/**
 * Which SodGroup is on duty for the given date, per the rotation:
 * each week (or each month, per `rotateEvery`) the whole roster shifts forward one weekday (Monday's group
 * moves to Tuesday, ..., Saturday's group wraps to Monday), computed from
 * the stored anchor Monday — nothing needs to be updated manually.
 * Returns null if the rotation hasn't been configured yet.
 */
export async function getSodGroupForDate(date: Date) {
  const settings = await prisma.sodRotationSettings.findUnique({ where: { id: 1 } });
  if (!settings) return null;

  let shifts: number;
  if (settings.rotateEvery === 'MONTHLY') {
    // Shift once per calendar month, counted from the anchor's month.
    const a = settings.anchorMonday;
    shifts = (date.getUTCFullYear() - a.getUTCFullYear()) * 12 + (date.getUTCMonth() - a.getUTCMonth());
  } else {
    const anchorMonday = mondayOfWeek(settings.anchorMonday);
    const targetMonday = mondayOfWeek(date);
    shifts = Math.round((targetMonday.getTime() - anchorMonday.getTime()) / (7 * DAY_MS));
  }

  const slot = slotForDate(date);
  let order = (slot - shifts) % SLOTS;
  if (order < 0) order += SLOTS;

  return prisma.sodGroup.findUnique({
    where: { order },
    include: { members: { include: { user: { select: { id: true, name: true, designation: true } } } } },
  });
}

/** Is this user one of the (possibly several) SODs assigned to this Work Plan? */
export async function isSodOfPlan(workPlanId: string, userId: string): Promise<boolean> {
  const row = await prisma.workPlanSod.findUnique({ where: { workPlanId_userId: { workPlanId, userId } } });
  return !!row;
}

/** Is this user on the SOD rotation for the given calendar day (UTC-midnight date)? */
export async function isSodOnDate(userId: string, date: Date): Promise<boolean> {
  const group = await getSodGroupForDate(date);
  return !!group?.members.some((m) => m.userId === userId);
}
