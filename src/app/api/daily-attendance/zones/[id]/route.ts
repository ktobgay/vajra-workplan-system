import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { findOverlappingZone, parsePolygonPoints } from '@/lib/geofence';

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 });
  const role = (session.user as any).role;
  if (role !== 'ADMIN' && role !== 'DIRECTOR') {
    return NextResponse.json({ error: 'Only Admin or Director can update site zones.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const data: Record<string, any> = {};
  if (typeof body.name === 'string') data.name = body.name.trim();
  if (typeof body.description === 'string') data.description = body.description.trim();
  if (body.radiusMeters !== undefined) data.radiusMeters = Math.max(10, Number(body.radiusMeters) || 150);
  if (body.active !== undefined) data.active = Boolean(body.active);
  if (Array.isArray(body.orgNodeIds)) data.orgNodeIds = body.orgNodeIds.map(String);

  const current = await prisma.attendanceZone.findUnique({ where: { id: params.id } });
  if (!current) return NextResponse.json({ error: 'Zone not found.' }, { status: 404 });

  const nextActive = data.active !== undefined ? Boolean(data.active) : current.active;
  const nextRadius = data.radiusMeters !== undefined ? Number(data.radiusMeters) : current.radiusMeters;
  if (nextActive) {
    const overlap = await findOverlappingZone({
      excludeId: current.id,
      latitude: current.latitude,
      longitude: current.longitude,
      radiusMeters: nextRadius,
      polygonPoints: parsePolygonPoints((current as any).polygonPoints),
    });
    if (overlap) {
      return NextResponse.json(
        { error: `Zone boundary overlaps or touches existing zone "${overlap.name}".` },
        { status: 409 }
      );
    }
  }

  const zone = await prisma.attendanceZone.update({ where: { id: params.id }, data });
  return NextResponse.json({ zone });
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 });
  const role = (session.user as any).role;
  if (role !== 'ADMIN' && role !== 'DIRECTOR') {
    return NextResponse.json({ error: 'Only Admin or Director can delete site zones.' }, { status: 403 });
  }

  await prisma.attendanceZone.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
