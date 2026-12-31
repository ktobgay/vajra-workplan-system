import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { canPlanResources, weeklyItemRequest } from '@/lib/weeklyExtras';

// The whole list of planned materials and vehicles of one item, saved at once.
export async function PUT(req: Request, { params }: { params: { id: string; itemId: string } }) {
  const r = await weeklyItemRequest(params);
  if ('error' in r) return r.error;
  if (!canPlanResources(r.ctx)) return NextResponse.json({ error: 'Only the head this work was sent to plans its materials and vehicles.' }, { status: 403 });

  const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
  const body = await req.json().catch(() => null);
  if (!Array.isArray(body?.materials) || !Array.isArray(body?.vehicleIds) || body.materials.length > 200 || body.vehicleIds.length > 50) return bad('Bad list.');
  const materials: { toolId: string; quantity: number }[] = [];
  for (const m of body.materials) {
    const quantity = Number(m?.quantity);
    if (typeof m?.toolId !== 'string') return bad('Pick a material.');
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000) return bad('Quantity must be a whole number, 1 or more.');
    if (materials.some((x) => x.toolId === m.toolId)) return bad('The same material is there twice. Change its quantity instead.');
    materials.push({ toolId: m.toolId, quantity });
  }
  const vehicleIds = [...new Set(body.vehicleIds as unknown[])].filter((v): v is string => typeof v === 'string');
  const [tools, vehicles] = await Promise.all([
    prisma.toolEquipment.count({ where: { id: { in: materials.map((m) => m.toolId) } } }),
    prisma.driverVehicle.count({ where: { id: { in: vehicleIds } } }),
  ]);
  if (tools !== materials.length) return bad('One of these materials is no longer in the store list.');
  if (vehicles !== vehicleIds.length) return bad('One of these vehicles is no longer in the list.');

  const itemId = r.ctx.item.id;
  await prisma.$transaction([
    prisma.weeklyItemMaterial.deleteMany({ where: { itemId } }),
    prisma.weeklyItemVehicle.deleteMany({ where: { itemId } }),
    prisma.weeklyItemMaterial.createMany({ data: materials.map((m, order) => ({ itemId, ...m, order })) }),
    prisma.weeklyItemVehicle.createMany({ data: vehicleIds.map((driverVehicleId, order) => ({ itemId, driverVehicleId, order })) }),
  ]);
  return NextResponse.json({ ok: true });
}
