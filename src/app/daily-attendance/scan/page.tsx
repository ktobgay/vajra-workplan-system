'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import jsQR from 'jsqr';
import { ArrowLeft, Camera, CameraOff, CheckCircle2, Clock, Info, XCircle } from 'lucide-react';

type Result = {
  ok: boolean;
  name?: string;
  detail?: string;
  status?: string;
  statusLabel?: string;
  already?: boolean;
  markedBy?: string;
  time?: string;
  error?: string;
};

const SAME_CODE_PAUSE_MS = 5000; // ignore the same card held in front of the camera
const RESUME_AFTER_MS = 2200; // ready for the next person

/**
 * Scan ID-card QR codes to mark today's Daily Attendance: Present, or LP
 * after 07:45. Opened from Daily Attendance → Scan, or directly when a card is
 * scanned with the phone's own camera (?c=…).
 */
export default function AttendanceScanPage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const busyRef = useRef(false);
  const lastRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const [camera, setCamera] = useState<'off' | 'starting' | 'on' | 'denied' | 'unsupported'>('off');
  const [result, setResult] = useState<Result | null>(null);
  const [recent, setRecent] = useState<(Result & { at: number })[]>([]);

  const submit = useCallback(async (code: string) => {
    busyRef.current = true;
    let r: Result;
    try {
      const res = await fetch('/api/daily-attendance/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const d = await res.json().catch(() => ({}));
      r = res.ok ? { ok: true, ...d } : { ok: false, error: d.error || 'Could not mark attendance.' };
    } catch {
      r = { ok: false, error: 'No connection — check the network and scan again.' };
    }
    setResult(r);
    if (r.ok) setRecent((list) => [{ ...r, at: Date.now() }, ...list].slice(0, 30));
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(r.ok && !r.already ? 80 : [60, 60, 60]);
    setTimeout(() => {
      busyRef.current = false;
    }, RESUME_AFTER_MS);
  }, []);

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
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      streamRef.current = stream;
      const v = videoRef.current!;
      v.srcObject = stream;
      await v.play();
      setCamera('on');
    } catch {
      setCamera('denied');
    }
  }, []);

  // Read frames while the camera is on.
  useEffect(() => {
    if (camera !== 'on') return;
    let raf = 0;
    let lastScan = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (busyRef.current || t - lastScan < 180) return;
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
      submit(hit.data);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [camera, submit]);

  // A card scanned with the phone's own camera lands here with ?c=…
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get('c');
    if (c) {
      submit(c);
      window.history.replaceState(null, '', '/daily-attendance/scan');
    }
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
  }, [submit]);

  const tone = !result ? '' : !result.ok ? 'scan-bad' : result.already ? 'scan-info' : result.status === 'LATE_PRESENT' ? 'scan-late' : 'scan-good';
  const Icon = !result ? Info : !result.ok ? XCircle : result.already ? Info : result.status === 'LATE_PRESENT' ? Clock : CheckCircle2;

  return (
    <div className="scan-page">
      <div className="scan-head">
        <Link href="/daily-attendance" className="scan-back">
          <ArrowLeft size={16} /> Daily Attendance
        </Link>
        <h1>Scan attendance</h1>
        <p className="meta">Scan each person’s ID card. Before 07:45 → Present, after → LP (Late Present). You can still change anyone’s status on Daily Attendance.</p>
      </div>

      <div className={`scan-viewport${camera === 'on' ? ' on' : ''}`}>
        <video ref={videoRef} playsInline muted />
        <canvas ref={canvasRef} hidden />
        {camera === 'on' && <div className="scan-frame" aria-hidden />}
        {camera !== 'on' && (
          <div className="scan-placeholder">
            {camera === 'denied' ? (
              <>
                <CameraOff size={30} />
                <strong>Camera blocked</strong>
                <span>Allow camera access for this site in your browser settings, then try again.</span>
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
      </div>
      {camera === 'on' && (
        <button type="button" className="btn btn-secondary scan-stop" onClick={stop}>
          Stop camera
        </button>
      )}

      {result && (
        <div className={`scan-result ${tone}`} role="status">
          <Icon size={26} />
          <div>
            {result.ok ? (
              <>
                <strong>{result.name}</strong>
                {result.detail && <span className="scan-detail">{result.detail}</span>}
                <span>
                  {result.already ? `Already marked ${result.statusLabel} by ${result.markedBy}` : `${result.statusLabel} · ${result.time}`}
                </span>
              </>
            ) : (
              <span>{result.error}</span>
            )}
          </div>
        </div>
      )}

      {recent.length > 0 && (
        <div className="card scan-recent">
          <div className="scan-recent-head">
            <strong>Scanned this session</strong>
            <span className="meta">{recent.filter((r) => !r.already).length} marked</span>
          </div>
          {recent.map((r) => (
            <div key={r.at} className="scan-recent-row">
              <span>{r.name}</span>
              <span className={`scan-pill ${r.already ? 'scan-info' : r.status === 'LATE_PRESENT' ? 'scan-late' : 'scan-good'}`}>
                {r.already ? 'Already marked' : r.status === 'LATE_PRESENT' ? `LP ${r.time}` : `P ${r.time}`}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
