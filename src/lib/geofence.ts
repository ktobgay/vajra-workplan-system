import { prisma } from './prisma';

const EARTH_RADIUS_METERS = 6371000;

export type LatLngPoint = { lat: number; lng: number };

export function haversineDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_METERS * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function isPointInPolygon(lat: number, lng: number, poly: LatLngPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].lat;
    const yi = poly[i].lng;
    const xj = poly[j].lat;
    const yj = poly[j].lng;
    const intersect = yi > lng !== yj > lng && lat < ((xj - xi) * (lng - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distanceToPolygonMeters(lat: number, lng: number, poly: LatLngPoint[]): number {
  if (poly.length === 0) return Infinity;
  if (isPointInPolygon(lat, lng, poly)) return 0;

  const metersPerLat = 111320;
  const metersPerLng = 111320 * Math.cos((lat * Math.PI) / 180);
  let minDist = Infinity;

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ax = (a.lng - lng) * metersPerLng;
    const ay = (a.lat - lat) * metersPerLat;
    const bx = (b.lng - lng) * metersPerLng;
    const by = (b.lat - lat) * metersPerLat;

    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
    const px = ax + t * dx;
    const py = ay + t * dy;
    const d = Math.hypot(px, py);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

export function parsePolygonPoints(raw: unknown): LatLngPoint[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((p: any) => ({ lat: Number(p?.lat), lng: Number(p?.lng) }))
    .filter((p) => !Number.isNaN(p.lat) && !Number.isNaN(p.lng));
}

export type GeofenceResult = {
  allowed: boolean;
  zoneName: string | null;
  distanceMeters: number | null;
  error?: string;
};

/**
 * Evaluates whether a QR scan at (latitude, longitude) is inside an active
 * AttendanceZone (supports both Polygon boundaries and Circle radius).
 */
export async function evaluateAttendanceGeofence(params: {
  latitude?: number | null;
  longitude?: number | null;
  gpsAccuracy?: number | null;
  orgNodeId?: string | null;
  bypassAllowed?: boolean;
}): Promise<GeofenceResult> {
  const activeZones = await prisma.attendanceZone.findMany({ where: { active: true } });
  if (activeZones.length === 0) {
    return { allowed: true, zoneName: null, distanceMeters: null };
  }

  let candidateZones = activeZones;
  if (params.orgNodeId) {
    const specific = activeZones.filter((z) => z.orgNodeIds.includes(params.orgNodeId!));
    const globalZones = activeZones.filter((z) => z.orgNodeIds.length === 0);
    candidateZones = specific.length > 0 ? specific : globalZones.length > 0 ? globalZones : activeZones;
  }

  const lat = params.latitude;
  const lng = params.longitude;
  if (typeof lat !== 'number' || typeof lng !== 'number' || Number.isNaN(lat) || Number.isNaN(lng)) {
    if (params.bypassAllowed) {
      return { allowed: true, zoneName: 'Override (No GPS)', distanceMeters: null };
    }
    return {
      allowed: false,
      zoneName: null,
      distanceMeters: null,
      error: 'GPS location is required to scan attendance. Please enable location on your phone.',
    };
  }

  const accuracyBuffer = Math.min(Math.max(0, Number(params.gpsAccuracy) || 0), 50);
  let nearest = candidateZones[0];
  let minOutsideDist = Infinity;
  let matched: { name: string; distance: number } | null = null;

  for (const z of candidateZones) {
    const poly = parsePolygonPoints((z as any).polygonPoints);
    if (poly.length >= 3) {
      const edgeDist = distanceToPolygonMeters(lat, lng, poly);
      if (edgeDist < minOutsideDist) {
        minOutsideDist = edgeDist;
        nearest = z;
      }
      if (edgeDist <= accuracyBuffer && !matched) {
        matched = { name: z.name, distance: Math.round(edgeDist) };
      }
    } else {
      const dist = haversineDistanceMeters(lat, lng, z.latitude, z.longitude);
      const outsideBy = Math.max(0, dist - z.radiusMeters);
      if (outsideBy < minOutsideDist) {
        minOutsideDist = dist;
        nearest = z;
      }
      if (dist <= z.radiusMeters + accuracyBuffer && !matched) {
        matched = { name: z.name, distance: Math.round(dist) };
      }
    }
  }

  if (matched) {
    return { allowed: true, zoneName: matched.name, distanceMeters: matched.distance };
  }

  if (params.bypassAllowed) {
    return {
      allowed: true,
      zoneName: `${nearest.name} (Override)`,
      distanceMeters: Math.round(minOutsideDist),
    };
  }

  const roundedDist = Math.round(minOutsideDist);
  const isPoly = parsePolygonPoints((nearest as any).polygonPoints).length >= 3;
  return {
    allowed: false,
    zoneName: nearest.name,
    distanceMeters: roundedDist,
    error: isPoly
      ? `Outside ${nearest.name} boundary! You are ${roundedDist}m outside the site fence.`
      : `Outside allowed zone! You are ${roundedDist}m away from ${nearest.name} (allowed radius: ${nearest.radiusMeters}m).`,
  };
}

function segmentsIntersect(a: LatLngPoint, b: LatLngPoint, c: LatLngPoint, d: LatLngPoint): boolean {
  const ccw = (p1: LatLngPoint, p2: LatLngPoint, p3: LatLngPoint) =>
    (p3.lng - p1.lng) * (p2.lat - p1.lat) > (p2.lng - p1.lng) * (p3.lat - p1.lat);
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

function samplePolygonBoundary(poly: LatLngPoint[]): LatLngPoint[] {
  const pts: LatLngPoint[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const steps = Math.max(2, Math.min(20, Math.ceil(haversineDistanceMeters(a.lat, a.lng, b.lat, b.lng) / 10)));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      pts.push({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });
    }
  }
  return pts;
}

/**
 * Checks whether a candidate zone (circle or polygon) overlaps or touches
 * any existing active AttendanceZone.
 */
export async function findOverlappingZone(candidate: {
  excludeId?: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  polygonPoints?: LatLngPoint[];
}): Promise<{ id: string; name: string } | null> {
  const existing = await prisma.attendanceZone.findMany({ where: { active: true } });
  const candPoly = candidate.polygonPoints && candidate.polygonPoints.length >= 3 ? candidate.polygonPoints : null;

  for (const z of existing) {
    if (candidate.excludeId && z.id === candidate.excludeId) continue;
    const zPoly = parsePolygonPoints((z as any).polygonPoints);
    const zIsPoly = zPoly.length >= 3;

    if (!candPoly && !zIsPoly) {
      // Circle vs Circle
      const dist = haversineDistanceMeters(candidate.latitude, candidate.longitude, z.latitude, z.longitude);
      if (dist <= candidate.radiusMeters + z.radiusMeters) {
        return { id: z.id, name: z.name };
      }
    } else if (candPoly && !zIsPoly) {
      // Polygon vs Circle
      if (distanceToPolygonMeters(z.latitude, z.longitude, candPoly) <= z.radiusMeters) {
        return { id: z.id, name: z.name };
      }
    } else if (!candPoly && zIsPoly) {
      // Circle vs Polygon
      if (distanceToPolygonMeters(candidate.latitude, candidate.longitude, zPoly) <= candidate.radiusMeters) {
        return { id: z.id, name: z.name };
      }
    } else if (candPoly && zIsPoly) {
      // Polygon vs Polygon: vertex-in-poly or edge intersection
      const cSamples = samplePolygonBoundary(candPoly);
      const zSamples = samplePolygonBoundary(zPoly);
      if (cSamples.some((p) => isPointInPolygon(p.lat, p.lng, zPoly))) return { id: z.id, name: z.name };
      if (zSamples.some((p) => isPointInPolygon(p.lat, p.lng, candPoly))) return { id: z.id, name: z.name };
      for (let i = 0; i < candPoly.length; i++) {
        const a = candPoly[i];
        const b = candPoly[(i + 1) % candPoly.length];
        for (let j = 0; j < zPoly.length; j++) {
          const c = zPoly[j];
          const d = zPoly[(j + 1) % zPoly.length];
          if (segmentsIntersect(a, b, c, d)) return { id: z.id, name: z.name };
        }
      }
    }
  }
  return null;
}
