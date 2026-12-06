import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { storeSession, parseDay } from '@/lib/storeAccess';
import { getNodesUserCanFill } from '@/lib/org';
import { materialRequestSelect, readPhoto, str } from '@/lib/materialRequests';

/**
 * Material requests — a head asks the store for something that isn't in
 * stock. The Store & Procurement head (or Director) sees every request;
 * everyone else sees their own.
 */
export async function GET(req: Request) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  const status = new URL(req.url).searchParams.get('status');
  const where: Record<string, any> = s.isStore ? {} : { requestedById: s.user.id };
  if (status && ['PENDING', 'ORDERED', 'RECEIVED', 'REJECTED'].includes(status)) where.status = status;
  const [rows, units] = await Promise.all([
    prisma.materialRequest.findMany({ where, select: materialRequestSelect, orderBy: [{ createdAt: 'desc' }], take: 500 }),
    getNodesUserCanFill(s.user.id, s.user.systemRole),
  ]);
  return NextResponse.json({ rows, isStore: s.isStore, units: units.map((u) => ({ id: u.id, name: u.name })) });
}

export async function POST(req: Request) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Invalid form data' }, { status: 400 });
  }
  const itemName = str(form, 'itemName');
  if (!itemName) return NextResponse.json({ error: 'Item name is required.' }, { status: 400 });
  const quantity = Number(str(form, 'quantity'));
  if (!Number.isFinite(quantity) || quantity <= 0) return NextResponse.json({ error: 'Quantity must be more than 0.' }, { status: 400 });

  const units = await getNodesUserCanFill(s.user.id, s.user.systemRole);
  const wanted = str(form, 'orgNodeId');
  const orgNodeId = wanted && units.some((u) => u.id === wanted) ? wanted : units[0]?.id ?? null;

  const p = await readPhoto(form);
  if (p.error) return NextResponse.json({ error: p.error }, { status: 400 });

  const row = await prisma.materialRequest.create({
    data: {
      itemName,
      specification: str(form, 'specification') || null,
      quantity,
      unit: str(form, 'unit') || null,
      purpose: str(form, 'purpose') || null,
      siteLocation: str(form, 'siteLocation') || null,
      neededBy: parseDay(str(form, 'neededBy')),
      photo: p.photo ?? null,
      photoType: p.photoType ?? null,
      orgNodeId,
      requestedById: s.user.id,
    },
    select: materialRequestSelect,
  });
  return NextResponse.json(row, { status: 201 });
}
