// Weekly Plan, VCSC-2 only: the materials and vehicles a receiver plans for an
// item, and the drawings its sender adds. Plans only: nothing here holds stock
// or books a vehicle.
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { currentSite, prisma } from '@/lib/prisma';
import { driverVehicleLabel } from '@/lib/driverVehicle';
import { canEditPlan, canManageWeeklyPlans, weeklyHeadNodeIds } from '@/lib/weeklyPlan';
import type { WeeklyExtras } from '@/lib/weeklyPlanShared';

export const hasWeeklyExtras = () => currentSite() === 'vcsc2';

/** One item with what the signed-in user may do on it; null when it isn't in this plan. */
export async function loadWeeklyItem(session: any, params: { id: string; itemId: string }) {
  const user = { id: session.user.id as string, systemRole: session.user.role as string };
  const item = await prisma.weeklyPlanItem.findUnique({ where: { id: params.itemId }, include: { weeklyPlan: { select: { status: true, ownerNodeId: true, weekStart: true, weekEnd: true } } } });
  if (!item || item.weeklyPlanId !== params.id) return null;
  // "manage" here = may change every field: whoever made the plan.
  const manage = await canEditPlan(user, item.weeklyPlan);
  const mine = await weeklyHeadNodeIds(user.id);
  const headsSection = !!item.sectionId && mine.includes(item.sectionId);
  const headsCell = !!item.cellId && mine.includes(item.cellId);
  return { user, item, manage, mine, headsSection, headsCell };
}

type Loaded = NonNullable<Awaited<ReturnType<typeof loadWeeklyItem>>>;
const received = (c: Loaded) => c.item.weeklyPlan.status === 'PUBLISHED' && (c.headsSection || c.headsCell);

/** Materials and vehicles: whoever the item was sent to, or a head for their own work in their own plan. */
export function canPlanResources(c: Loaded): boolean {
  const owner = c.item.weeklyPlan.ownerNodeId;
  return received(c) || (c.manage && !!owner && (c.item.sectionId === owner || c.item.cellId === owner));
}

/** Drawings: whoever made the plan, or the section head who added the item. */
export const canChangeDrawings = (c: Loaded) => c.manage || (received(c) && c.headsSection && c.item.addedBySection);

/** Whoever can see the item can open its drawings. */
export async function canSeeItem(c: Loaded): Promise<boolean> {
  return c.manage || received(c) || c.user.systemRole === 'ADMIN' || c.user.systemRole === 'DIRECTOR' || (await canManageWeeklyPlans(c.user));
}

/** Sign-in, site and item checks shared by the routes for these. */
export async function weeklyItemRequest(params: { id: string; itemId: string }): Promise<{ error: NextResponse } | { ctx: Loaded }> {
  const session = await getServerSession(authOptions);
  if (!session) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  const ctx = hasWeeklyExtras() ? await loadWeeklyItem(session, params) : null;
  return ctx ? { ctx } : { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
}

/** Adds each item's materials, vehicles and drawings (without the files themselves). Unchanged on VCSC-1. */
export async function withWeeklyExtras<T extends { id: string }>(items: T[]): Promise<(T & Partial<WeeklyExtras>)[]> {
  if (!hasWeeklyExtras() || items.length === 0) return items;
  const where = { itemId: { in: items.map((i) => i.id) } };
  const [materials, vehicles, drawings] = await Promise.all([
    prisma.weeklyItemMaterial.findMany({ where, orderBy: { order: 'asc' }, include: { tool: { select: { code: true, name: true, specification: true, unit: true } } } }),
    prisma.weeklyItemVehicle.findMany({ where, orderBy: { order: 'asc' }, include: { driverVehicle: { select: { driverName: true, vehicle: true } } } }),
    prisma.weeklyItemDrawing.findMany({ where, orderBy: { createdAt: 'asc' }, include: { file: { select: { fileName: true, size: true } } } }),
  ]);
  return items.map((i) => ({
    ...i,
    materials: materials.filter((m) => m.itemId === i.id).map((m) => ({ toolId: m.toolId, quantity: m.quantity, ...m.tool })),
    vehicles: vehicles.filter((v) => v.itemId === i.id).map((v) => ({ id: v.driverVehicleId, label: driverVehicleLabel(v.driverVehicle) })),
    drawings: drawings.filter((d) => d.itemId === i.id).map((d) => ({ id: d.id, ...d.file })),
  }));
}

/** Unfinished work copied into a new week keeps its materials, vehicles and drawings (the same files). */
export async function copyWeeklyExtras(fromItemId: string, toItemId: string) {
  if (!hasWeeklyExtras()) return;
  const where = { itemId: fromItemId };
  const [materials, vehicles, drawings] = await Promise.all([
    prisma.weeklyItemMaterial.findMany({ where }),
    prisma.weeklyItemVehicle.findMany({ where }),
    prisma.weeklyItemDrawing.findMany({ where }),
  ]);
  await prisma.weeklyItemMaterial.createMany({ data: materials.map((m) => ({ itemId: toItemId, toolId: m.toolId, quantity: m.quantity, order: m.order })) });
  await prisma.weeklyItemVehicle.createMany({ data: vehicles.map((v) => ({ itemId: toItemId, driverVehicleId: v.driverVehicleId, order: v.order })) });
  await prisma.weeklyItemDrawing.createMany({ data: drawings.map((d) => ({ itemId: toItemId, fileId: d.fileId, createdAt: d.createdAt })) });
}

/** Deletes these stored files if no item uses them any more. */
export async function dropUnusedDrawings(fileIds: string[]) {
  if (fileIds.length > 0) await prisma.weeklyDrawingFile.deleteMany({ where: { id: { in: fileIds }, items: { none: {} } } });
}

const TYPES: { ext: string; mime: string; is: (b: Buffer) => boolean }[] = [
  { ext: 'pdf', mime: 'application/pdf', is: (b) => b.toString('latin1', 0, 5) === '%PDF-' },
  { ext: 'jpg', mime: 'image/jpeg', is: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'png', mime: 'image/png', is: (b) => b.toString('latin1', 1, 4) === 'PNG' && b[0] === 0x89 },
  { ext: 'webp', mime: 'image/webp', is: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
  { ext: 'dwg', mime: 'application/octet-stream', is: (b) => /^AC10\d\d/.test(b.toString('latin1', 0, 6)) },
  { ext: 'dxf', mime: 'application/octet-stream', is: (b) => /^(\s*999[^\n]*\n[^\n]*\n)*\s*0\s+SECTION\s/.test(b.toString('latin1', 0, 2000)) },
];
/** Goes by what is in the file, not by its name. */
export const drawingType = (data: Buffer) => TYPES.find((t) => t.is(data)) ?? null;
