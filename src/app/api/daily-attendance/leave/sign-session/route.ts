import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import crypto from 'crypto';
import QRCode from 'qrcode';
import { authOptions } from '@/lib/auth';
import { isSignature } from '@/lib/leave';
import { currentSite, prisma, runWithSite } from '@/lib/prisma';

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Prune sign sessions older than 24 hours
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  await prisma.leaveSignSession.deleteMany({ where: { createdAt: { lt: cutoff } } }).catch(() => {});

  const token = crypto.randomBytes(12).toString('hex');
  await prisma.leaveSignSession.create({ data: { token } });

  const origin = req.headers.get('origin') || req.nextUrl.origin;
  // The phone isn't signed in, so the link says which site it is for.
  const signUrl = `${origin}/daily-attendance/leave/sign?token=${token}&s=${currentSite()}`;
  const qrDataUrl = await QRCode.toDataURL(signUrl, { width: 220, margin: 1 });

  return NextResponse.json({ token, signUrl, qrDataUrl });
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const token = req.nextUrl.searchParams.get('token')?.trim();
  if (!token) return NextResponse.json({ error: 'token required' }, { status: 400 });

  const row = await prisma.leaveSignSession.findUnique({ where: { token } });
  if (!row) return NextResponse.json({ error: 'Session expired or not found' }, { status: 404 });

  return NextResponse.json({ signed: !!row.signature, signature: row.signature });
}

/** From the phone, without signing in: the one-time token is the permission. */
export async function PUT(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const token = typeof body?.token === 'string' ? body.token.trim() : '';
  const signature = typeof body?.signature === 'string' ? body.signature : '';

  if (!token || !isSignature(signature)) {
    return NextResponse.json({ error: 'Valid token and signature image required' }, { status: 400 });
  }

  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const { count } = await runWithSite(String(body.site ?? ''), async () =>
    prisma.leaveSignSession.updateMany({ where: { token, signature: null, createdAt: { gte: cutoff } }, data: { signature } })
  );
  if (!count) return NextResponse.json({ error: 'This sign link has expired or was already used. Show a new QR and try again.' }, { status: 404 });

  return NextResponse.json({ ok: true });
}
