import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { parseDay, storeSession } from '@/lib/storeAccess';
import { loadMaterialRequest, materialRequestSelect, readPhoto, str } from '@/lib/materialRequests';

const STATUSES = ['PENDING', 'ORDERED', 'RECEIVED', 'REJECTED'] as const;

/**
 * The store head moves a request along (status, remark, linked Master Data
 * item). The person who asked can change their own request while it's still
 * PENDING. Sent as multipart form data so a photo can come along.
 */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  const cur = await prisma.materialRequest.findUnique({ where: { id: params.id }, select: { requestedById: true, status: true } });
  if (!cur) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const isOwner = cur.requestedById === s.user.id;
  if (!s.isStore && !(isOwner && cur.status === 'PENDING'))
    return NextResponse.json({ error: 'Only the store head can update this request once it is being handled.' }, { status: 403 });

  const form = await req.formData();
  const data: Record<string, any> = {};

  if (isOwner && cur.status === 'PENDING') {
    const itemName = str(form, 'itemName');
    if (itemName !== undefined) {
      if (!itemName) return NextResponse.json({ error: 'Item name is required.' }, { status: 400 });
      data.itemName = itemName;
    }
    const q = str(form, 'quantity');
    if (q !== undefined) {
      const n = Number(q);
      if (!Number.isFinite(n) || n <= 0) return NextResponse.json({ error: 'Quantity must be more than 0.' }, { status: 400 });
      data.quantity = n;
    }
    for (const k of ['specification', 'unit', 'purpose', 'siteLocation'] as const) {
      const v = str(form, k);
      if (v !== undefined) data[k] = v || null;
    }
    const nb = str(form, 'neededBy');
    if (nb !== undefined) data.neededBy = parseDay(nb);
    const p = await readPhoto(form);
    if (p.error) return NextResponse.json({ error: p.error }, { status: 400 });
    if (p.photo !== undefined) {
      data.photo = p.photo;
      data.photoType = p.photoType;
    }
  }

  if (s.isStore) {
    const st = str(form, 'status');
    if (st !== undefined) {
      if (!(STATUSES as readonly string[]).includes(st)) return NextResponse.json({ error: 'Unknown status' }, { status: 400 });
      data.status = st;
      data.handledById = s.user.id;
    }
    const rm = str(form, 'storeRemark');
    if (rm !== undefined) {
      data.storeRemark = rm || null;
      data.handledById = s.user.id;
    }
    const toolId = str(form, 'toolId');
    if (toolId !== undefined) data.toolId = toolId || null;
  }

  if (Object.keys(data).length === 0) return NextResponse.json(await loadMaterialRequest(params.id));
  const row = await prisma.materialRequest.update({ where: { id: params.id }, data, select: materialRequestSelect });
  return NextResponse.json(row);
}

/** The requester can withdraw a PENDING request; the store head can delete any. */
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  const cur = await prisma.materialRequest.findUnique({ where: { id: params.id }, select: { requestedById: true, status: true } });
  if (!cur) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!s.isStore && !(cur.requestedById === s.user.id && cur.status === 'PENDING'))
    return NextResponse.json({ error: 'Only a pending request can be withdrawn.' }, { status: 403 });
  await prisma.materialRequest.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
