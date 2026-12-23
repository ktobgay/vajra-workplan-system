import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canManagePeople } from '@/lib/managementAccess';
import { canManageDriverVehicleMasterData } from '@/lib/org';

const KINDS = new Set(['USER', 'WORKER', 'DRIVER']);
const MAX_BYTES = 1.5 * 1024 * 1024;

function target(req: Request) {
  const sp = new URL(req.url).searchParams;
  const kind = sp.get('kind') || '';
  const id = sp.get('id') || '';
  return KINDS.has(kind) && id ? { kind, id } : null;
}

// ?kind=USER|WORKER|DRIVER&id=… — the half photo from Master Data.
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const t = target(req);
  if (!t) return NextResponse.json({ error: 'kind and id are required' }, { status: 400 });
  const photo = await prisma.personPhoto.findUnique({ where: { kind_subjectId: { kind: t.kind, subjectId: t.id } } });
  if (!photo) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Uint8Array(photo.image), { headers: { 'Content-Type': photo.mime, 'Cache-Control': 'private, max-age=60' } });
}

/** Drivers' photos follow Drivers & Vehicles' own rule (it includes the Mechanical unit head). */
async function mayChange(user: any, kind: string) {
  if (kind === 'DRIVER') return canManageDriverVehicleMasterData({ id: user.id, systemRole: user.role });
  return canManagePeople(user);
}

/** Body: multipart form with `file` (JPG / PNG / WebP, up to 1.5 MB). */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const t = target(req);
  if (!t) return NextResponse.json({ error: 'kind and id are required' }, { status: 400 });
  if (!(await mayChange(session.user, t.kind))) return NextResponse.json({ error: 'You can’t change this person’s photo.' }, { status: 403 });
  const exists =
    t.kind === 'USER'
      ? await prisma.user.count({ where: { id: t.id } })
      : t.kind === 'DRIVER'
        ? await prisma.driverVehicle.count({ where: { id: t.id } })
        : await prisma.worker.count({ where: { id: t.id } });
  if (!exists) return NextResponse.json({ error: 'That person no longer exists.' }, { status: 404 });

  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string') return NextResponse.json({ error: 'Choose a photo.' }, { status: 400 });
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return NextResponse.json({ error: 'The photo must be JPG, PNG or WebP.' }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'The photo is too big (1.5 MB at most).' }, { status: 400 });
  const image = Buffer.from(await file.arrayBuffer());
  await prisma.personPhoto.upsert({
    where: { kind_subjectId: { kind: t.kind, subjectId: t.id } },
    create: { kind: t.kind, subjectId: t.id, image, mime: file.type },
    update: { image, mime: file.type, sourceId: null },
  });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const t = target(req);
  if (!t) return NextResponse.json({ error: 'kind and id are required' }, { status: 400 });
  if (!(await mayChange(session.user, t.kind))) return NextResponse.json({ error: 'You can’t change this person’s photo.' }, { status: 403 });
  await prisma.personPhoto.deleteMany({ where: { kind: t.kind, subjectId: t.id } });
  return NextResponse.json({ ok: true });
}
