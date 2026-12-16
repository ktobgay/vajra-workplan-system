import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { findOverlappingZone } from '@/lib/geofence';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 });

  const userId = (session.user as any).id as string;
  const [zones, orgNodes, user] = await Promise.all([
    prisma.attendanceZone.findMany({ orderBy: { createdAt: 'desc' } }),
    prisma.orgNode.findMany({ orderBy: [{ type: 'asc' }, { name: 'asc' }], select: { id: true, name: true, type: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { systemRole: true, canBypassGeofence: true } }),
  ]);

  return NextResponse.json({
    zones,
    orgNodes,
    canManage: user?.systemRole === 'ADMIN' || user?.systemRole === 'DIRECTOR',
    canBypassGeofence: user?.systemRole === 'ADMIN' || Boolean(user?.canBypassGeofence),
  });
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 });
  const role = (session.user as any).role;
  if (role !== 'ADMIN' && role !== 'DIRECTOR') {
    return NextResponse.json({ error: 'Only Admin or Director can create site zones.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const polygonPoints = Array.isArray(body.polygonPoints)
    ? body.polygonPoints
        .map((p: any) => ({ lat: Number(p?.lat), lng: Number(p?.lng) }))
        .filter((p: any) => !Number.isNaN(p.lat) && !Number.isNaN(p.lng))
    : [];

  let latitude = Number(body.latitude);
  let longitude = Number(body.longitude);
  if (polygonPoints.length >= 3 && (Number.isNaN(latitude) || Number.isNaN(longitude))) {
    latitude = polygonPoints.reduce((s: number, p: any) => s + p.lat, 0) / polygonPoints.length;
    longitude = polygonPoints.reduce((s: number, p: any) => s + p.lng, 0) / polygonPoints.length;
  }

  const radiusMeters = Math.max(10, Number(body.radiusMeters) || 150);
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const orgNodeIds = Array.isArray(body.orgNodeIds) ? body.orgNodeIds.map(String) : [];

  if (!name || Number.isNaN(latitude) || Number.isNaN(longitude)) {
    return NextResponse.json({ error: 'Zone name and location (or at least 3 boundary points) are required.' }, { status: 400 });
  }

  const overlap = await findOverlappingZone({ latitude, longitude, radiusMeters, polygonPoints });
  if (overlap) {
    return NextResponse.json(
      { error: `Zone boundary overlaps or touches existing zone "${overlap.name}". Please mark it outside.` },
      { status: 409 }
    );
  }

  const zone = await prisma.attendanceZone.create({
    data: {
      name,
      description,
      latitude,
      longitude,
      radiusMeters,
      polygonPoints: polygonPoints.length >= 3 ? polygonPoints : undefined,
      orgNodeIds,
      active: true,
    },
  });

  return NextResponse.json({ zone }, { status: 201 });
}
