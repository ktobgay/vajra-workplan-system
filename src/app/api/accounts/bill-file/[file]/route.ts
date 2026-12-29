import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { accountsSession, jpegToPdf } from '@/lib/imprest';

export const dynamic = 'force-dynamic';

/** A bill: <id>.jpg or <id>.pdf. A photo asked for as .pdf is put on a page. ?download=1 saves it. */
export async function GET(req: NextRequest, { params }: { params: { file: string } }) {
  const s = await accountsSession();
  if ('error' in s) return s.error;
  const m = /^([a-z0-9]+)\.(jpg|pdf)$/.exec(params.file);
  const row = m ? await prisma.imprestBill.findUnique({ where: { id: m[1] } }) : null;
  if (!m || !row) return NextResponse.json({ error: 'Bill not found.' }, { status: 404 });
  let data: Buffer | null = Buffer.from(row.data);
  let mime = row.mime;
  if (m[2] === 'pdf' && mime === 'image/jpeg') {
    data = jpegToPdf(data);
    mime = 'application/pdf';
  }
  if (!data || (m[2] === 'jpg' && mime !== 'image/jpeg')) return NextResponse.json({ error: 'Bill not found.' }, { status: 404 });
  const name = row.fileName.replace(/\.[^.]*$/, '').replace(/[^\w .()-]+/g, '_') || 'bill';
  return new NextResponse(data as any, {
    headers: {
      'Content-Type': mime,
      'Content-Disposition': `${req.nextUrl.searchParams.get('download') === '1' ? 'attachment' : 'inline'}; filename="${name}.${m[2]}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
