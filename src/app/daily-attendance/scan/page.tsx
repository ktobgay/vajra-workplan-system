'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import jsQR from 'jsqr';
import { ArrowLeft, Camera, CameraOff, CheckCircle2, Clock, FileText, XCircle } from 'lucide-react';

type Choice = 'PRESENT' | 'LATE_PRESENT';
type Person = { code: string; name: string; detail: string; status: string | null; statusLabel: string | null; markedBy: string | null; documentsUrl: string | null };
type Done = { ok: true; name: string; status: Choice; time: string; changed: boolean } | { ok: false; error: string };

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
  const [person, setPerson] = useState<Person | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [recent, setRecent] = useState<{ at: number; name: string; status: Choice; time: string }[]>([]);

  const post = async (body: Record<string, string>) => {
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

  // A card was read: show who it is and wait for Present / LP.
  const identify = useCallback(
    async (code: string) => {
      pausedRef.current = true;
      setDone(null);
      try {
        const d = await post({ code });
        setPerson({ code, name: d.name, detail: d.detail, status: d.status, statusLabel: d.statusLabel, markedBy: d.markedBy, documentsUrl: d.documentsUrl ?? null });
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
      const d = await post({ code: person.code, status });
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

  // Read frames while the camera is on (paused while a person is on screen).
  useEffect(() => {
    if (camera !== 'on') return;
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
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
  }, [identify]);


  return (
    <div className="scan-page">
      <div className="scan-head">
        <Link href="/daily-attendance" className="scan-back">
          <ArrowLeft size={16} /> Daily Attendance
        </Link>
        <h1>Scan attendance</h1>
        <p className="meta">Scan each person’s ID card, then choose Present or LP. You can still change anyone’s status on Daily Attendance.</p>
      </div>

      <div className={`scan-viewport${camera === 'on' ? ' on' : ''}`}>
        <video ref={videoRef} playsInline muted />
        <canvas ref={canvasRef} hidden />
        {camera === 'on' && !person && <div className="scan-frame" aria-hidden />}
        {camera !== 'on' && !person && (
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
            {person.documentsUrl && (
              <a href={person.documentsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, justifyContent: 'center' }}>
                <FileText size={16} /> View documents
              </a>
            )}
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
