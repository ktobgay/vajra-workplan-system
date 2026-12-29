import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { accountsSession, jpegSize } from '@/lib/imprest';

export const dynamic = 'force-dynamic';

const MAX = 8 * 1024 * 1024;

/** Stores one bill (form field "file"): a JPEG — the page turns every photo into one — or a PDF. */
export async function POST(req: NextRequest) {
  const s = await accountsSession();
  if ('error' in s) return s.error;
  if (Number(req.headers.get('content-length') ?? 0) > MAX + 100_000) return NextResponse.json({ error: 'The file is too big (8 MB at most).' }, { status: 413 });
  const file = (await req.formData().catch(() => null))?.get('file');
  if (!file || typeof file === 'string') return NextResponse.json({ error: 'Choose a photo or PDF.' }, { status: 400 });
  if (file.size > MAX) return NextResponse.json({ error: 'The file is too big (8 MB at most).' }, { status: 413 });
  const data = Buffer.from(await file.arrayBuffer());
  // Go by what is in the file, not by what it says it is.
  const mime = jpegSize(data) ? 'image/jpeg' : data.subarray(0, 5).toString('latin1') === '%PDF-' ? 'application/pdf' : null;
  if (!mime) return NextResponse.json({ error: 'Only photos and PDF files can be attached.' }, { status: 415 });
  const ext = mime === 'image/jpeg' ? 'jpg' : 'pdf';
  const fileName = `${(file.name || 'bill').replace(/\.[^.]*$/, '').replace(/[^\w .()-]+/g, '_').slice(0, 100) || 'bill'}.${ext}`;
  const row = await prisma.imprestBill.create({ data: { mime, fileName, data, uploadedById: s.user.id }, select: { id: true } });
  return NextResponse.json({ ok: true, billUrl: `/api/accounts/bill-file/${row.id}.${ext}`, billFileName: fileName });
}
