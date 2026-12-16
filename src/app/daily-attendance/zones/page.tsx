'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Footprints, MapPin, Navigation, RotateCcw, Trash2 } from 'lucide-react';

type LatLngPoint = { lat: number; lng: number };

type Zone = {
  id: string;
  name: string;
  description: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  polygonPoints?: LatLngPoint[] | null;
  active: boolean;
  orgNodeIds: string[];
};

type OrgNode = { id: string; name: string; type: string; shiftStartTime?: string | null; shiftLateAfter?: string | null };

declare global {
  interface Window {
    L: any;
  }
}

function haversineMeters(a: LatLngPoint, b: LatLngPoint) {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * (2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x)));
}

function distToPolygonMeters(lat: number, lng: number, poly: LatLngPoint[]): number {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].lat;
    const yi = poly[i].lng;
    const xj = poly[j].lat;
    const yj = poly[j].lng;
    if (yi > lng !== yj > lng && lat < ((xj - xi) * (lng - yi)) / (yj - yi || 1e-12) + xi) inside = !inside;
  }
  if (inside) return 0;
  const mLat = 111320;
  const mLng = 111320 * Math.cos((lat * Math.PI) / 180);
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ax = (a.lng - lng) * mLng;
    const ay = (a.lat - lat) * mLat;
    const bx = (b.lng - lng) * mLng;
    const by = (b.lat - lat) * mLat;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < minD) minD = d;
  }
  return minD;
}

export default function AttendanceZonesPage() {
  const mapElRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const draftMarkerRef = useRef<any>(null);
  const draftCircleRef = useRef<any>(null);
  const draftPolyRef = useRef<any>(null);
  const draftPolyMarkersRef = useRef<any[]>([]);
  const zoneLayersRef = useRef<any[]>([]);
  const walkWatchRef = useRef<number | null>(null);
  const userDotRef = useRef<any>(null);

  const [zones, setZones] = useState<Zone[]>([]);
  const [liveGps, setLiveGps] = useState<{ lat: number; lng: number; acc: number; ts: number } | null>(null);
  const [orgNodes, setOrgNodes] = useState<OrgNode[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [leafletReady, setLeafletReady] = useState(false);

  const [mode, setMode] = useState<'circle' | 'polygon'>('polygon');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [radius, setRadius] = useState(150);
  const [polyPoints, setPolyPoints] = useState<LatLngPoint[]>([]);
  const [walking, setWalking] = useState(false);
  const [selectedNodes, setSelectedNodes] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    const [zRes, sRes] = await Promise.all([
      fetch('/api/daily-attendance/zones'),
      fetch('/api/daily-attendance/shifts'),
    ]);
    if (!zRes.ok) {
      setError('Failed to load site zones.');
      setLoading(false);
      return;
    }
    const data = await zRes.json();
    const sData = sRes.ok ? await sRes.json() : null;
    setZones(data.zones || []);
    setOrgNodes(sData?.nodes || data.orgNodes || []);
    setCanManage(Boolean(data.canManage));
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Load Leaflet CSS & JS from CDN once
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.L) {
      setLeafletReady(true);
      return;
    }
    if (!document.getElementById('leaflet-css')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css';
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }
    const script = document.createElement('script');
    script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    script.onload = () => setLeafletReady(true);
    document.body.appendChild(script);
  }, []);

  const setDraftCircle = useCallback(
    (newLat: number, newLng: number, rad = radius) => {
      setLat(newLat.toFixed(6));
      setLng(newLng.toFixed(6));
      const L = window.L;
      const map = mapRef.current;
      if (!L || !map) return;
      if (draftMarkerRef.current) map.removeLayer(draftMarkerRef.current);
      if (draftCircleRef.current) map.removeLayer(draftCircleRef.current);
      draftMarkerRef.current = L.marker([newLat, newLng]).addTo(map).bindPopup('Zone Center').openPopup();
      draftCircleRef.current = L.circle([newLat, newLng], {
        radius: rad,
        color: '#1b5e20',
        fillColor: '#2e7d32',
        fillOpacity: 0.2,
      }).addTo(map);
    },
    [radius]
  );

  // Initialize Leaflet map
  useEffect(() => {
    if (!leafletReady || !mapElRef.current || mapRef.current) return;
    const L = window.L;
    const startLat = zones[0]?.latitude ?? 27.4728;
    const startLng = zones[0]?.longitude ?? 89.6393;
    const map = L.map(mapElRef.current).setView([startLat, startLng], 15);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);
    mapRef.current = map;
  }, [leafletReady, zones]);

  // Handle map click based on current mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const handler = (e: any) => {
      if (mode === 'circle') {
        setDraftCircle(e.latlng.lat, e.latlng.lng);
      } else {
        setPolyPoints((prev) => [...prev, { lat: e.latlng.lat, lng: e.latlng.lng }]);
      }
    };
    map.on('click', handler);

  return () => {
      map.off('click', handler);
    };
  }, [leafletReady, mode, setDraftCircle]);

  // Draw draft polygon & corner markers
  useEffect(() => {
    const L = window.L;
    const map = mapRef.current;
    if (!L || !map) return;
    if (draftPolyRef.current) {
      map.removeLayer(draftPolyRef.current);
      draftPolyRef.current = null;
    }
    draftPolyMarkersRef.current.forEach((m) => map.removeLayer(m));
    draftPolyMarkersRef.current = [];

    if (mode === 'polygon' && polyPoints.length > 0) {
      if (draftMarkerRef.current) {
        map.removeLayer(draftMarkerRef.current);
        draftMarkerRef.current = null;
      }
      if (draftCircleRef.current) {
        map.removeLayer(draftCircleRef.current);
        draftCircleRef.current = null;
      }
      polyPoints.forEach((p, idx) => {
        const m = L.circleMarker([p.lat, p.lng], {
          radius: 5,
          color: '#1b5e20',
          fillColor: '#4caf50',
          fillOpacity: 1,
        })
          .addTo(map)
          .bindTooltip(`Corner ${idx + 1}`);
        draftPolyMarkersRef.current.push(m);
      });
      if (polyPoints.length >= 2) {
        const latlngs = polyPoints.map((p) => [p.lat, p.lng]);
        draftPolyRef.current =
          polyPoints.length >= 3
            ? L.polygon(latlngs, { color: '#1b5e20', fillColor: '#2e7d32', fillOpacity: 0.22 }).addTo(map)
            : L.polyline(latlngs, { color: '#1b5e20', dashArray: '5,5' }).addTo(map);
      }
    }
  }, [polyPoints, mode, leafletReady]);

  // Render saved zones on map
  useEffect(() => {
    const L = window.L;
    const map = mapRef.current;
    if (!L || !map) return;
    zoneLayersRef.current.forEach((l) => map.removeLayer(l));
    zoneLayersRef.current = [];
    for (const z of zones) {
      const color = z.active ? '#0d47a1' : '#78909c';
      const poly = Array.isArray(z.polygonPoints) ? z.polygonPoints : [];
      if (poly.length >= 3) {
        const layer = L.polygon(
          poly.map((p) => [p.lat, p.lng]),
          { color, fillColor: color, fillOpacity: 0.18 }
        )
          .addTo(map)
          .bindPopup(`<b>${z.name}</b><br/>Boundary: ${poly.length} corners`);
        zoneLayersRef.current.push(layer);
      } else {
        const circle = L.circle([z.latitude, z.longitude], {
          radius: z.radiusMeters,
          color,
          fillColor: color,
          fillOpacity: 0.18,
        })
          .addTo(map)
          .bindPopup(`<b>${z.name}</b><br/>Radius: ${z.radiusMeters}m`);
        zoneLayersRef.current.push(circle);
      }
    }
  }, [zones, leafletReady]);

  useEffect(() => {
    if (draftCircleRef.current) draftCircleRef.current.setRadius(radius);
  }, [radius]);

  // Auto-Record GPS Walk (every 8 meters)
  useEffect(() => {
    if (!walking) {
      if (walkWatchRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(walkWatchRef.current);
        walkWatchRef.current = null;
      }
      return;
    }
    if (!navigator.geolocation) {
      setError('Geolocation is not supported in this browser.');
      setWalking(false);
      return;
    }
    walkWatchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        if ((pos.coords.accuracy || 999) > 35) return; // ignore coarse jumps
        const pt = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (mapRef.current) mapRef.current.panTo([pt.lat, pt.lng]);
        setPolyPoints((prev) => {
          const last = prev[prev.length - 1];
          if (last && haversineMeters(last, pt) < 8) return prev;
          return [...prev, pt];
        });
      },
      (err) => setError('GPS Walk error: ' + err.message),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 }
    );

  return () => {
      if (walkWatchRef.current !== null) navigator.geolocation.clearWatch(walkWatchRef.current);
    };
  }, [walking]);

  // Continuous live GPS watch so Admin sees real-time distance from zones while walking
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const acc = Math.round(pos.coords.accuracy || 999);
        const now = Date.now();
        setLiveGps((prev) => {
          if (prev && prev.acc <= 25 && acc > 60 && now - prev.ts < 60000) return prev;
          return { lat: pos.coords.latitude, lng: pos.coords.longitude, acc, ts: now };
        });
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 }
    );

  return () => navigator.geolocation.clearWatch(id);
  }, []);

  // Draw live blue dot for Admin's current position on the map
  useEffect(() => {
    const L = window.L;
    const map = mapRef.current;
    if (!L || !map || !liveGps) return;
    if (userDotRef.current) {
      userDotRef.current.setLatLng([liveGps.lat, liveGps.lng]);
    } else {
      userDotRef.current = L.circleMarker([liveGps.lat, liveGps.lng], {
        radius: 7,
        color: '#ffffff',
        weight: 2,
        fillColor: '#2563eb',
        fillOpacity: 1,
      })
        .addTo(map)
        .bindTooltip('You (Live)');
    }
  }, [liveGps, leafletReady]);

  function pinCurrentCorner() {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        if (mapRef.current) mapRef.current.setView([latitude, longitude], 17);
        if (mode === 'circle') {
          setDraftCircle(latitude, longitude);
        } else {
          setPolyPoints((prev) => [...prev, { lat: latitude, lng: longitude }]);
        }
      },
      (err) => setError('GPS error: ' + err.message),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  async function createZone(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (mode === 'polygon' && polyPoints.length < 3) {
      setError('Please add at least 3 boundary corners (walk around or click on the map).');
      return;
    }
    setSaving(true);
    try {
      const payload =
        mode === 'polygon'
          ? { name, description, polygonPoints: polyPoints, orgNodeIds: selectedNodes }
          : { name, description, latitude: parseFloat(lat), longitude: parseFloat(lng), radiusMeters: radius, orgNodeIds: selectedNodes };

      const res = await fetch('/api/daily-attendance/zones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to save zone.');
      setName('');
      setDescription('');
      setPolyPoints([]);
      setWalking(false);
      setSelectedNodes([]);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
    setSaving(false);
  }

  async function editRadius(z: Zone) {
    const val = prompt(`New radius in meters for "${z.name}" (20 - 5000):`, String(z.radiusMeters));
    if (val === null) return;
    const num = parseInt(val.trim(), 10);
    if (Number.isNaN(num) || num < 10) return;
    setError('');
    const res = await fetch(`/api/daily-attendance/zones/${z.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ radiusMeters: num }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to update radius.');
      return;
    }
    await load();
  }

  async function toggleActive(z: Zone) {
    setError('');
    const res = await fetch(`/api/daily-attendance/zones/${z.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: !z.active }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to update zone.');
      return;
    }
    await load();
  }

  async function removeZone(z: Zone) {
    if (!confirm(`Delete site zone "${z.name}"?`)) return;
    await fetch(`/api/daily-attendance/zones/${z.id}`, { method: 'DELETE' });
    await load();
  }
  async function saveShift(nodeId: string, shiftStartTime: string, shiftLateAfter: string) {
    setError('');
    const res = await fetch('/api/daily-attendance/shifts', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgNodeId: nodeId, shiftStartTime, shiftLateAfter }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to save shift.');
      return;
    }
    await load();
  }

  return (
    <div>
      <div className="top-actions">
        <div>
          <Link href="/daily-attendance" className="btn btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
            <ArrowLeft size={16} /> Back to Daily Attendance
          </Link>
          <h2 style={{ margin: 0 }}>Site Zones (Walk Boundary or Circle)</h2>
          <div className="meta">
            Walk around an irregular site to pin its exact corners, or drop a circle pin. Scans outside active zones are blocked.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={pinCurrentCorner}>
            <Navigation size={15} /> {mode === 'polygon' ? 'Pin Current Corner (GPS)' : 'Use My Current Location'}
          </button>
          {mode === 'polygon' && (
            <button
              type="button"
              className={walking ? 'btn btn-primary' : 'btn btn-secondary'}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              onClick={() => setWalking((w) => !w)}
            >
              <Footprints size={15} /> {walking ? 'Stop Boundary Walk' : 'Auto-Record Walk (GPS)'}
            </button>
          )}
        </div>
      </div>

      {error && <p style={{ color: '#b03434', fontSize: 13 }}>{error}</p>}

      {liveGps && (() => {
        const activeZones = zones.filter((z) => z.active);
        if (activeZones.length === 0) {

  return (
            <div style={{ marginBottom: 12, padding: '8px 12px', borderRadius: 8, background: '#eef4ff', color: '#1e3a8a', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <MapPin size={15} /> Live GPS Active (±{liveGps.acc}m) — Save a zone to see live distance from it.
            </div>
          );
        }
        const buffer = Math.min(Math.max(0, liveGps.acc), 50);
        let best = activeZones[0];
        let bestOutside = Infinity;
        let insideZone: Zone | null = null;
        let insideDist = 0;

        for (const z of activeZones) {
          const poly = Array.isArray(z.polygonPoints) ? z.polygonPoints : [];
          if (poly.length >= 3) {
            const ed = distToPolygonMeters(liveGps.lat, liveGps.lng, poly);
            if (ed <= buffer && !insideZone) {
              insideZone = z;
              insideDist = ed;
            }
            if (ed < bestOutside) {
              bestOutside = ed;
              best = z;
            }
          } else {
            const d = haversineMeters({ lat: liveGps.lat, lng: liveGps.lng }, { lat: z.latitude, lng: z.longitude });
            if (d <= z.radiusMeters + buffer && !insideZone) {
              insideZone = z;
              insideDist = d;
            }
            const outBy = Math.max(0, d - z.radiusMeters);
            if (outBy < bestOutside) {
              bestOutside = outBy;
              best = z;
            }
          }
        }
        const inside = Boolean(insideZone);
        const fmt = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)}m`);

  return (
          <div
            style={{
              marginBottom: 12,
              padding: '8px 12px',
              borderRadius: 8,
              background: inside ? '#d7edd8' : '#f8d7d7',
              color: inside ? '#1b5e20' : '#8e1b1b',
              fontSize: 13,
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <MapPin size={15} />
            {inside && insideZone
              ? `✓ Inside ${insideZone.name}${insideDist > 0 ? ` (${fmt(insideDist)} from center)` : ' (Inside boundary)'}`
              : `✗ Outside ${best.name} — ${fmt(bestOutside)} away`}
          </div>
        );
      })()}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
              <MapPin size={16} /> {mode === 'polygon' ? `Walk / Tap Corners (${polyPoints.length} pinned)` : 'Map — Click to Pin Center'}
            </h3>
            {mode === 'polygon' && polyPoints.length > 0 && (
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setPolyPoints((p) => p.slice(0, -1))}>
                  <RotateCcw size={13} /> Undo
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setPolyPoints([])}>
                  Clear
                </button>
              </div>
            )}
          </div>
          <div ref={mapElRef} style={{ width: '100%', height: 390, borderRadius: 8, border: '1px solid #d5d9d4' }} />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {canManage && (
            <div className="card">
              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                <button
                  type="button"
                  className={mode === 'polygon' ? 'btn btn-primary' : 'btn btn-secondary'}
                  onClick={() => setMode('polygon')}
                >
                  Walk / Polygon Boundary
                </button>
                <button
                  type="button"
                  className={mode === 'circle' ? 'btn btn-primary' : 'btn btn-secondary'}
                  onClick={() => {
                    setWalking(false);
                    setMode('circle');
                  }}
                >
                  Circle Radius
                </button>
              </div>
              <form onSubmit={createZone} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <input type="text" required placeholder="Zone Name (e.g. Irregular Site Boundary)" value={name} onChange={(e) => setName(e.target.value)} />
                <input type="text" placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />

                {mode === 'circle' ? (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <input type="number" step="any" required placeholder="Latitude" value={lat} onChange={(e) => setLat(e.target.value)} />
                      <input type="number" step="any" required placeholder="Longitude" value={lng} onChange={(e) => setLng(e.target.value)} />
                    </div>
                    <div>
                      <label className="meta" style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>Allowed Radius</span>
                        <b>{radius}m</b>
                      </label>
                      <input type="range" min={20} max={2000} step={10} value={radius} onChange={(e) => setRadius(Number(e.target.value))} style={{ width: '100%' }} />
                    </div>
                  </>
                ) : (
                  <div className="meta" style={{ padding: 8, background: '#f5f6f4', borderRadius: 6 }}>
                    Walk to each corner of the site and tap <b>Pin Current Corner (GPS)</b>, turn on <b>Auto-Record Walk</b>, or tap corners on the map. ({polyPoints.length} / min 3 corners)
                  </div>
                )}

                {orgNodes.length > 0 && (
                  <div>
                    <div className="meta" style={{ marginBottom: 4 }}>Restrict to Units / Sections (leave unchecked for All):</div>
                    <div style={{ maxHeight: 110, overflowY: 'auto', border: '1px solid #e1e4df', borderRadius: 6, padding: 8, fontSize: 12 }}>
                      {orgNodes.map((n) => (
                        <label key={n.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                          <input
                            type="checkbox"
                            checked={selectedNodes.includes(n.id)}
                            onChange={(e) =>
                              setSelectedNodes((prev) => (e.target.checked ? [...prev, n.id] : prev.filter((x) => x !== n.id)))
                            }
                          />
                          <span>{n.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Site Zone'}
                </button>
              </form>
            </div>
          )}

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Saved Site Zones ({zones.length})</h3>
            {loading ? (
              <p className="meta">Loading…</p>
            ) : zones.length === 0 ? (
              <p className="meta">No site zones defined yet. QR scanning works everywhere until you add an active zone.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {zones.map((z) => {
                  const poly = Array.isArray(z.polygonPoints) ? z.polygonPoints : [];

  return (
                    <div key={z.id} style={{ padding: 10, border: '1px solid #e1e4df', borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontWeight: 600 }}>{z.name}</div>
                        <div className="meta">
                          {poly.length >= 3 ? (
                            <b>Polygon ({poly.length} corners)</b>
                          ) : (
                            <>
                              {z.latitude.toFixed(5)}, {z.longitude.toFixed(5)} · <b>{z.radiusMeters}m</b>
                            </>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => mapRef.current?.setView([z.latitude, z.longitude], 16)}
                        >
                          View
                        </button>
                        {canManage && (
                          <>
                            {poly.length < 3 && (
                              <button type="button" className="btn btn-secondary" onClick={() => editRadius(z)}>
                                Radius
                              </button>
                            )}
                            <button type="button" className="btn btn-secondary" onClick={() => toggleActive(z)}>
                              {z.active ? 'Active' : 'Paused'}
                            </button>
                            <button type="button" className="btn btn-secondary" onClick={() => removeZone(z)} title="Delete zone">
                              <Trash2 size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Department Shift Timings for Auto Present / LP */}
      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>Department Shift Timings (Auto Present / LP on Scan)</h3>
        <p className="meta" style={{ marginBottom: 12 }}>
          Set Start Time &amp; Late After (Bhutan Time). When a worker&apos;s department has a shift set, scanning their QR automatically marks <b>Present</b> or <b>LP</b> and keeps the camera running continuously!
        </p>
        <div className="table-scroll">
          <table className="plan-table">
            <thead>
              <tr>
                <th>Department / Unit</th>
                <th>Start Time</th>
                <th>Late After (BTT)</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {orgNodes.map((n) => (
                <tr key={n.id}>
                  <td>
                    <b>{n.name}</b> <span className="meta">({n.type})</span>
                  </td>
                  <td>
                    <input
                      type="time"
                      defaultValue={n.shiftStartTime || ''}
                      id={`shift-start-${n.id}`}
                      disabled={!canManage}
                      style={{ width: 130 }}
                    />
                  </td>
                  <td>
                    <input
                      type="time"
                      defaultValue={n.shiftLateAfter || ''}
                      id={`shift-late-${n.id}`}
                      disabled={!canManage}
                      style={{ width: 130 }}
                    />
                  </td>
                  <td>
                    {canManage && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => {
                          const s = (document.getElementById(`shift-start-${n.id}`) as HTMLInputElement)?.value || '';
                          const l = (document.getElementById(`shift-late-${n.id}`) as HTMLInputElement)?.value || '';
                          saveShift(n.id, s, l);
                        }}
                      >
                        Save Shift
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
