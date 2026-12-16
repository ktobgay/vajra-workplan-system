'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import jsQR from 'jsqr';
import { ArrowLeft, Camera, CameraOff, CheckCircle2, Clock, MapPin, XCircle } from 'lucide-react';

type Choice = 'PRESENT' | 'LATE_PRESENT';
type Person = { code: string; name: string; detail: string; status: string | null; statusLabel: string | null; markedBy: string | null };
type Done = { ok: true; name: string; status: Choice; time: string; changed: boolean } | { ok: false; error: string };
type Zone = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  polygonPoints?: { lat: number; lng: number }[] | null;
  active: boolean;
};

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function distToPolygon(lat: number, lng: number, poly: { lat: number; lng: number }[]): number {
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

const SAME_CODE_PAUSE_MS = 4000; // ignore the same card still held in front of the camera
const SHOW_DONE_MS = 1600; // how long the "marked" confirmation stays before scanning again

/**
 * Scan ID-card QR codes for today's Daily Attendance. Each scan shows who it
 * is; the person scanning picks Present or LP, then it's saved. Opened from
 * Daily Attendance → Scan QR, or directly when a card is scanned with the
 * phone's own camera (?c=…).
 */
export default function AttendanceScanPage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pausedRef = useRef(false); // true while a person is on screen waiting for Present/LP
  const lastRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const [camera, setCamera] = useState<'off' | 'starting' | 'on' | 'denied' | 'unsupported'>('off');
  const [camErr, setCamErr] = useState('');
  const [person, setPerson] = useState<Person | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [recent, setRecent] = useState<{ at: number; name: string; status: Choice; time: string }[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [gps, setGps] = useState<{ latitude: number; longitude: number; accuracy: number; ts: number } | null>(null);
  const gpsRef = useRef<{ latitude: number; longitude: number; accuracy: number; ts: number } | null>(null);
  const [gpsError, setGpsError] = useState('');

  useEffect(() => {
    fetch('/api/daily-attendance/zones')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.zones && setZones(d.zones.filter((z: Zone) => z.active)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('GPS not supported on this device.');
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const acc = Math.round(pos.coords.accuracy || 999);
        const now = Date.now();
        setGps((prev) => {
          if (prev && prev.accuracy <= 25 && acc > 60 && now - prev.ts < 60000) return prev;
          const next = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: acc, ts: now };
          gpsRef.current = next;
          return next;
        });
        setGpsError('');
      },
      (err) => setGpsError(err.message),
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  const post = async (body: Record<string, any>) => {
    const res = await fetch('/api/daily-attendance/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'Something went wrong.');
    return d;
  };
  const buzz = (pattern: number | number[]) => typeof navigator !== 'undefined' && 'vibrate' in navigator && navigator.vibrate(pattern);

  const resume = useCallback((afterMs = 0) => {
    setTimeout(() => {
      pausedRef.current = false;
    }, afterMs);
  }, []);

  // A card was read: auto-mark if department shift is configured, otherwise wait for Present / LP.
  const identify = useCallback(
    async (code: string) => {
      pausedRef.current = true;
      setDone(null);
      try {
        const curGps = gpsRef.current;
        const d = await post({
          code,
          auto: true,
          latitude: curGps?.latitude ?? null,
          longitude: curGps?.longitude ?? null,
          gpsAccuracy: curGps?.accuracy ?? null,
        });
        if (d.saved) {
          setPerson(null);
          const st: Choice = d.status;
          setDone({ ok: true, name: d.name, status: st, time: d.time, changed: !!d.previous && d.previous !== st });
          setRecent((list) => [{ at: Date.now(), name: d.name, status: st, time: d.time }, ...list.filter((r) => r.name !== d.name)].slice(0, 40));
          buzz(80);
          resume(1200);
          return;
        }
        setPerson({ code, name: d.name, detail: d.detail, status: d.status, statusLabel: d.statusLabel, markedBy: d.markedBy });
        buzz(60);
      } catch (e: any) {
        setPerson(null);
        setDone({ ok: false, error: e.message === 'Failed to fetch' ? 'No connection — check the network and scan again.' : e.message });
        buzz([60, 60, 60]);
        resume(SHOW_DONE_MS);
      }
    },
    [resume]
  );

  async function choose(status: Choice) {
    if (!person) return;
    setSaving(true);
    try {
      const d = await post({
        code: person.code,
        status,
        latitude: gps?.latitude ?? null,
        longitude: gps?.longitude ?? null,
        gpsAccuracy: gps?.accuracy ?? null,
      });
      setDone({ ok: true, name: d.name, status, time: d.time, changed: !!d.previous && d.previous !== status });
      setRecent((list) => [{ at: Date.now(), name: d.name, status, time: d.time }, ...list.filter((r) => r.name !== d.name)].slice(0, 40));
      buzz(80);
    } catch (e: any) {
      setDone({ ok: false, error: e.message });
    }
    setSaving(false);
    setPerson(null);
    resume(SHOW_DONE_MS);
  }

  function skip() {
    setPerson(null);
    resume(300);
  }

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCamera('off');
  }, []);

  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamera('unsupported');
      return;
    }
    setCamera('starting');
    setCamErr('');
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      } catch {
        // Fallback to any available camera (e.g. laptop webcam or phones that reject facingMode)
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      streamRef.current = stream;
      const v = videoRef.current;
      if (v) {
        v.srcObject = stream;
        await v.play().catch(() => {});
      }
      setCamera('on');
    } catch (err: any) {
      setCamErr(err?.message || err?.name || 'Camera permission denied or camera is busy.');
      setCamera('denied');
    }
  }, []);

  // Read frames while the camera is on (paused while a person is on screen).
  useEffect(() => {
    if (camera !== 'on') return;
    if (videoRef.current && streamRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
    if (videoRef.current && videoRef.current.paused) {
      videoRef.current.play().catch(() => {});
    }
    let raf = 0;
    let lastScan = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (pausedRef.current || t - lastScan < 180) return;
      lastScan = t;
      const v = videoRef.current;
      const c = canvasRef.current;
      if (!v || !c || v.readyState < 2 || !v.videoWidth) return;
      // Work on a smaller copy — quicker, and plenty for a QR code.
      const scale = Math.min(1, 640 / v.videoWidth);
      c.width = Math.round(v.videoWidth * scale);
      c.height = Math.round(v.videoHeight * scale);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(v, 0, 0, c.width, c.height);
      const img = ctx.getImageData(0, 0, c.width, c.height);
      const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
      if (!hit?.data) return;
      const now = Date.now();
      if (hit.data === lastRef.current.code && now - lastRef.current.at < SAME_CODE_PAUSE_MS) return;
      lastRef.current = { code: hit.data, at: now };
      identify(hit.data);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [camera, identify]);

  // A card scanned with the phone's own camera lands here with ?c=…
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get('c');
    if (c) {
      identify(c);
      window.history.replaceState(null, '', '/daily-attendance/scan');
    }
  }, [identify]);

  // Stop camera ONLY when leaving the page
  useEffect(() => {
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);


  return (
    <div className="scan-page">
      <div className="scan-head">
        <Link href="/daily-attendance" className="scan-back">
          <ArrowLeft size={16} /> Daily Attendance
        </Link>
        <h1>Scan attendance</h1>
        <p className="meta">Scan each person’s ID card, then choose Present or LP. You can still change anyone’s status on Daily Attendance.</p>
        {(() => {
          if (gpsError) {
            return (
              <div style={{ marginTop: 8, padding: '6px 10px', borderRadius: 6, background: '#f8d7d7', color: '#8e1b1b', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <MapPin size={14} /> GPS Error: {gpsError}
              </div>
            );
          }
          if (!gps) {
            return (
              <div style={{ marginTop: 8, padding: '6px 10px', borderRadius: 6, background: '#fce6c4', color: '#8a4b00', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <MapPin size={14} /> Checking GPS location…
              </div>
            );
          }
          if (zones.length === 0) {
            return (
              <div style={{ marginTop: 8, padding: '6px 10px', borderRadius: 6, background: '#d7edd8', color: '#1b5e20', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <MapPin size={14} /> Location Ready (no site zone restrictions active)
              </div>
            );
          }
          const buffer = Math.min(Math.max(0, gps.accuracy), 50);
          let best = zones[0];
          let bestOutside = Infinity;
          let insideZone: Zone | null = null;
          let insideDist = 0;

          for (const z of zones) {
            const poly = Array.isArray(z.polygonPoints) ? z.polygonPoints : [];
            if (poly.length >= 3) {
              const ed = distToPolygon(gps.latitude, gps.longitude, poly);
              if (ed <= buffer && !insideZone) {
                insideZone = z;
                insideDist = ed;
              }
              if (ed < bestOutside) {
                bestOutside = ed;
                best = z;
              }
            } else {
              const d = haversineMeters(gps.latitude, gps.longitude, z.latitude, z.longitude);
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
          const distLabel = insideDist >= 1000 ? `${(insideDist / 1000).toFixed(2)} km` : `${Math.round(insideDist)}m`;
          const moveCloser = Math.max(1, Math.round(bestOutside));
          return (
            <div
              style={{
                marginTop: 8,
                padding: '6px 10px',
                borderRadius: 6,
                background: inside ? '#d7edd8' : '#f8d7d7',
                color: inside ? '#1b5e20' : '#8e1b1b',
                fontSize: 12,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <MapPin size={14} />
              {inside && insideZone
                ? `✓ Ready to Scan · Inside ${insideZone.name}${insideDist > 0 ? ` (${distLabel})` : ''}`
                : `✗ Outside ${best.name} · Move ${moveCloser >= 1000 ? `${(moveCloser / 1000).toFixed(2)} km` : `${moveCloser}m`} closer`}
            </div>
          );
        })()}
      </div>

      <div className={`scan-viewport${camera === 'on' ? ' on' : ''}`}>
        <video ref={videoRef} autoPlay playsInline muted />
        <canvas ref={canvasRef} hidden />
        {camera === 'on' && !person && <div className="scan-frame" aria-hidden />}
        {camera !== 'on' && !person && (
          <div className="scan-placeholder">
            {camera === 'denied' ? (
              <>
                <CameraOff size={30} />
                <strong>Camera unavailable</strong>
                <span>{camErr || 'Allow camera access for this site in your browser settings, then try again.'}</span>
              </>
            ) : camera === 'unsupported' ? (
              <>
                <CameraOff size={30} />
                <strong>No camera available</strong>
                <span>Open this page on a phone to scan cards.</span>
              </>
            ) : (
              <>
                <Camera size={30} />
                <strong>{camera === 'starting' ? 'Starting camera…' : 'Ready to scan'}</strong>
              </>
            )}
            {camera !== 'starting' && (
              <button type="button" className="btn btn-primary" onClick={start}>
                {camera === 'denied' ? 'Try again' : 'Start camera'}
              </button>
            )}
          </div>
        )}

        {person && (
          <div className="scan-choose" role="dialog" aria-label={`Mark ${person.name}`}>
            <strong className="scan-choose-name">{person.name}</strong>
            {person.detail && <span className="scan-choose-detail">{person.detail}</span>}
            {person.status ? (
              <span className="scan-choose-note">
                Already marked <b>{person.statusLabel}</b>
                {person.markedBy ? ` by ${person.markedBy}` : ''} — choose again to change it
              </span>
            ) : (
              <span className="scan-choose-note">Not marked yet today</span>
            )}
            <div className="scan-choose-btns">
              <button type="button" className={`scan-btn scan-btn-p${person.status === 'PRESENT' ? ' current' : ''}`} disabled={saving} onClick={() => choose('PRESENT')}>
                <CheckCircle2 size={22} /> Present
              </button>
              <button type="button" className={`scan-btn scan-btn-lp${person.status === 'LATE_PRESENT' ? ' current' : ''}`} disabled={saving} onClick={() => choose('LATE_PRESENT')}>
                <Clock size={22} /> LP
              </button>
            </div>
            <button type="button" className="scan-skip" disabled={saving} onClick={skip}>
              Skip
            </button>
          </div>
        )}
      </div>
      {camera === 'on' && !person && (
        <button type="button" className="btn btn-secondary scan-stop" onClick={stop}>
          Stop camera
        </button>
      )}

      {done && !person && (
        <div className={`scan-result ${!done.ok ? 'scan-bad' : done.status === 'LATE_PRESENT' ? 'scan-late' : 'scan-good'}`} role="status">
          {!done.ok ? <XCircle size={26} /> : done.status === 'LATE_PRESENT' ? <Clock size={26} /> : <CheckCircle2 size={26} />}
          <div>
            {done.ok ? (
              <>
                <strong>{done.name}</strong>
                <span>
                  {done.changed ? 'Changed to ' : 'Marked '}
                  {done.status === 'LATE_PRESENT' ? 'LP (Late Present)' : 'Present'} · {done.time}
                </span>
              </>
            ) : (
              <span>{done.error}</span>
            )}
          </div>
        </div>
      )}

      {recent.length > 0 && (
        <div className="card scan-recent">
          <div className="scan-recent-head">
            <strong>Marked this session</strong>
            <span className="meta">
              {recent.filter((r) => r.status === 'PRESENT').length} P · {recent.filter((r) => r.status === 'LATE_PRESENT').length} LP
            </span>
          </div>
          {recent.map((r) => (
            <div key={r.at} className="scan-recent-row">
              <span>{r.name}</span>
              <span className={`scan-pill ${r.status === 'LATE_PRESENT' ? 'scan-late' : 'scan-good'}`}>
                {r.status === 'LATE_PRESENT' ? 'LP' : 'P'} {r.time}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
