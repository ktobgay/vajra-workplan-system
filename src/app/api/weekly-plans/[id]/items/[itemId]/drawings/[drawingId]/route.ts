import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { canChangeDrawings, canSeeItem, dropUnusedDrawings, weeklyItemRequest } from '@/lib/weeklyExtras';

type Ctx = { params: { id: string; itemId: string; drawingId: string } };
const missing = () => NextResponse.json({ error: 'Not found' }, { status: 404 });

export async function GET(_req: Request, { params }: Ctx) {
  const r = await weeklyItemRequest(params);
  if ('error' in r) return r.error;
  if (!(await canSeeItem(r.ctx))) return missing();
  const row = await prisma.weeklyItemDrawing.findFirst({ where: { id: params.drawingId, itemId: params.itemId }, include: { file: true } });
  if (!row) return missing();
  // PDFs and photos open in the browser; CAD files download.
  const how = row.file.mime === 'application/octet-stream' ? 'attachment' : 'inline';
  const plain = row.file.fileName.replace(/[^\x20-\x7e]/g, '_');
  return new NextResponse(new Uint8Array(row.file.data), {
    headers: {
      'Content-Type': row.file.mime,
      'Content-Disposition': `${how}; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(row.file.fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=300',
    },
  });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const r = await weeklyItemRequest(params);
  if ('error' in r) return r.error;
  if (!canChangeDrawings(r.ctx)) return NextResponse.json({ error: 'Only whoever sends this work removes its drawings.' }, { status: 403 });
  const row = await prisma.weeklyItemDrawing.findFirst({ where: { id: params.drawingId, itemId: params.itemId }, select: { id: true, fileId: true } });
  if (!row) return missing();
  await prisma.weeklyItemDrawing.deleteMany({ where: { id: row.id } });
  await dropUnusedDrawings([row.fileId]);
  return NextResponse.json({ ok: true });
}
