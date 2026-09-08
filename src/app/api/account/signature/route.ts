import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import fs from 'fs';
import path from 'path';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

const ALLOWED_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
const MAX_BYTES = 2 * 1024 * 1024; // 2MB

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { id: (session.user as any).id },
    select: { signatureUrl: true },
  });
  return NextResponse.json(user || { signatureUrl: null });
}

/**
 * Uploads a SOD's e-signature image, shown on the Daily Work Report's
 * "Prepared by" line. Self-service — anyone can upload their own; Admin may
 * additionally upload on behalf of another user (passing `userId`) for
 * whoever can't do it themselves.
 */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const formData = await req.formData();
  const file = formData.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'A signature image file is required.' }, { status: 400 });

  const role = (session.user as any).role;
  const selfId = (session.user as any).id;
  const requestedUserId = formData.get('userId');
  const targetUserId = role === 'ADMIN' && typeof requestedUserId === 'string' && requestedUserId ? requestedUserId : selfId;
  if (targetUserId !== selfId && role !== 'ADMIN') {
    return NextResponse.json({ error: 'You can only upload your own signature.' }, { status: 403 });
  }

  const ext = ALLOWED_TYPES[file.type];
  if (!ext) return NextResponse.json({ error: 'Signature must be a PNG, JPEG, or WebP image.' }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'Signature image must be under 2MB.' }, { status: 400 });

  const target = await prisma.user.findUnique({ where: { id: targetUserId } });
  if (!target) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const dir = path.join(process.cwd(), 'public', 'signatures');
  fs.mkdirSync(dir, { recursive: true });
  const buf = Buffer.from(await file.arrayBuffer());
  fs.writeFileSync(path.join(dir, `${targetUserId}.${ext}`), buf);

  // Cache-bust so a re-upload shows immediately instead of a stale browser copy.
  const signatureUrl = `/signatures/${targetUserId}.${ext}?v=${Date.now()}`;
  const updated = await prisma.user.update({
    where: { id: targetUserId },
    data: { signatureUrl },
    select: { id: true, signatureUrl: true },
  });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as any).role;
  const selfId = (session.user as any).id;
  const body = await req.json().catch(() => ({}));
  const targetUserId = role === 'ADMIN' && body.userId ? body.userId : selfId;
  if (targetUserId !== selfId && role !== 'ADMIN') {
    return NextResponse.json({ error: 'You can only remove your own signature.' }, { status: 403 });
  }

  await prisma.user.update({ where: { id: targetUserId }, data: { signatureUrl: null } });
  return NextResponse.json({ ok: true });
}
