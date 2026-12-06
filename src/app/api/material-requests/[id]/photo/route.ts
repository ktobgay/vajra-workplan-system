import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { storeSession } from '@/lib/storeAccess';

/** The request's picture — visible to the requester and the store head. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  const row = await prisma.materialRequest.findUnique({ where: { id: params.id }, select: { photo: true, photoType: true, requestedById: true } });
  if (!row || !row.photo) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!s.isStore && row.requestedById !== s.user.id) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return new NextResponse(row.photo as unknown as ArrayBuffer, {
    headers: { 'Content-Type': row.photoType || 'image/jpeg', 'Cache-Control': 'private, max-age=3600' },
  });
}
