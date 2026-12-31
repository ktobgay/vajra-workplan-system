import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { canChangeDrawings, drawingType, weeklyItemRequest } from '@/lib/weeklyExtras';
import { DRAWING_MAX_BYTES, DRAWINGS_PER_ITEM } from '@/lib/weeklyPlanShared';

// Adds one drawing (form field "file") to an item. Kept in the database: the server's disk is wiped on every deploy.
export async function POST(req: Request, { params }: { params: { id: string; itemId: string } }) {
  const r = await weeklyItemRequest(params);
  if ('error' in r) return r.error;
  if (!canChangeDrawings(r.ctx)) return NextResponse.json({ error: 'Only whoever sends this work adds its drawings.' }, { status: 403 });

  const tooBig = () => NextResponse.json({ error: 'The drawing is too big (10 MB at most).' }, { status: 413 });
  if (Number(req.headers.get('content-length') ?? 0) > DRAWING_MAX_BYTES + 100_000) return tooBig();
  const file = (await req.formData().catch(() => null))?.get('file');
  if (!file || typeof file === 'string') return NextResponse.json({ error: 'Choose a drawing.' }, { status: 400 });
  if (file.size > DRAWING_MAX_BYTES) return tooBig();
  const data = Buffer.from(await file.arrayBuffer());
  const type = drawingType(data);
  if (!type) return NextResponse.json({ error: 'A drawing must be a PDF, photo (JPG, PNG, WebP), DWG or DXF file.' }, { status: 415 });
  const itemId = r.ctx.item.id;
  if ((await prisma.weeklyItemDrawing.count({ where: { itemId } })) >= DRAWINGS_PER_ITEM) return NextResponse.json({ error: `One work item can have ${DRAWINGS_PER_ITEM} drawings at most.` }, { status: 409 });

  const base = (file.name || 'drawing').replace(/\.[^.]*$/, '').replace(/[\u0000-\u001f"\\/:*?<>|]+/g, '_').trim().slice(0, 100) || 'drawing';
  const row = await prisma.weeklyItemDrawing.create({
    data: { item: { connect: { id: itemId } }, file: { create: { fileName: `${base}.${type.ext}`, mime: type.mime, size: data.length, data, uploadedById: r.ctx.user.id } } },
    select: { id: true },
  });
  return NextResponse.json(row, { status: 201 });
}
