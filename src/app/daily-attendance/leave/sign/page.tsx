'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';

function SignPadInner() {
  const sp = useSearchParams();
  const token = sp.get('token') || '';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const drawingRef = useRef(false);
  const [hasSig, setHasSig] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  // Keep canvas internal pixel resolution matched to full screen size
  useEffect(() => {
    const syncSize = () => {
      const c = canvasRef.current;
      const w = wrapRef.current;
      if (!c || !w) return;
      const rect = w.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      // Preserve existing drawing if resized
      const prev = hasSig ? c.toDataURL('image/png') : null;
      c.width = Math.floor(rect.width);
      c.height = Math.floor(rect.height);
      if (prev) {
        const img = new Image();
        img.onload = () => c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
        img.src = prev;
      }
    };
    syncSize();
    window.addEventListener('resize', syncSize);
    window.addEventListener('orientationchange', syncSize);
    return () => {
      window.removeEventListener('resize', syncSize);
      window.removeEventListener('orientationchange', syncSize);
    };
  }, [hasSig]);

  async function enterLandscapeFullscreen() {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
      const orient = screen.orientation as { lock?: (mode: string) => Promise<void> } | undefined;
      if (orient?.lock) {
        await orient.lock('landscape');
      }
    } catch {
      // iOS Safari / some browsers ignore orientation.lock without error
    }
  }

  function startDraw(x: number, y: number) {
    const c = canvasRef.current;
    const ctx = c?.getContext('2d');
    if (!ctx) return;
    drawingRef.current = true;
    ctx.strokeStyle = '#111827';
    ctx.fillStyle = '#111827';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.arc(x, y, 1.8, 0, Math.PI * 2);
    ctx.fill();
    setHasSig(true);
    ctx.beginPath();
    ctx.moveTo(x, y);
  }

  function moveDraw(x: number, y: number) {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.lineTo(x, y);
    ctx.stroke();
    setHasSig(true);
  }

  function endDraw() {
    drawingRef.current = false;
  }

  function clear() {
    const c = canvasRef.current;
    if (!c) return;
    c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setHasSig(false);
  }

  async function submit() {
    if (!token || !hasSig || !canvasRef.current) return;
    setSaving(true);
    setError('');
    try {
      const signature = canvasRef.current.toDataURL('image/png');
      const res = await fetch('/api/daily-attendance/leave/sign-session', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, signature, site: sp.get('s') }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error || 'Failed to save signature');
        return;
      }
      setDone(true);
    } finally {
      setSaving(false);
    }
  }

  if (!token) {
    return (
      <div style={{ padding: 24, textAlign: 'center', fontFamily: 'Arial, sans-serif' }}>
        <h3>Invalid Signature Link</h3>
        <p>Please scan the QR code again from the Leave Form.</p>
      </div>
    );
  }

  if (done) {
    return (
      <div style={{ position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, fontFamily: 'Arial, sans-serif', background: '#f0fdf4' }}>
        <div style={{ background: '#fff', padding: 28, borderRadius: 14, textAlign: 'center', boxShadow: '0 4px 16px rgba(0,0,0,0.08)', maxWidth: 380 }}>
          <div style={{ fontSize: 40, color: '#16a34a' }}>✓</div>
          <h2 style={{ margin: '8px 0' }}>Signature Submitted!</h2>
          <p style={{ color: '#4b5563', fontSize: 14 }}>Signature form me add ho gaya hai. Aap ye tab close kar sakte hain.</p>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        background: '#ffffff',
        fontFamily: 'Arial, sans-serif',
        overflow: 'hidden',
      }}
    >
      {/* Slim top toolbar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '8px 12px',
          background: '#1b3a24',
          color: '#fff',
          flexShrink: 0,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 14 }}>Sign Here</div>
        {error && <div style={{ fontSize: 12, color: '#fecaca' }}>{error}</div>}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button
            type="button"
            onClick={enterLandscapeFullscreen}
            style={{ padding: '7px 10px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.4)', background: 'transparent', color: '#fff', fontSize: 12, fontWeight: 600 }}
          >
            Landscape Fullscreen
          </button>
          <button
            type="button"
            onClick={clear}
            style={{ padding: '7px 12px', borderRadius: 6, border: 0, background: '#f3f4f6', color: '#111827', fontSize: 12, fontWeight: 700 }}
          >
            Clear
          </button>
          <button
            type="button"
            disabled={!hasSig || saving}
            onClick={submit}
            style={{
              padding: '7px 14px',
              borderRadius: 6,
              border: 0,
              background: hasSig ? '#f59e0b' : '#6b7280',
              color: '#111827',
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            {saving ? 'Saving…' : 'Submit'}
          </button>
        </div>
      </div>

      {/* Full-screen Signature Area */}
      <div ref={wrapRef} style={{ flex: 1, position: 'relative', background: '#fafafa' }}>
        {!hasSig && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
              color: '#9ca3af',
              fontSize: 18,
              fontWeight: 600,
            }}
          >
            Rotate phone to landscape &amp; sign anywhere on screen
          </div>
        )}
        <canvas
          ref={canvasRef}
          style={{ width: '100%', height: '100%', display: 'block', touchAction: 'none', cursor: 'crosshair' }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const r = e.currentTarget.getBoundingClientRect();
            startDraw(e.clientX - r.left, e.clientY - r.top);
          }}
          onPointerMove={(e) => {
            if (!drawingRef.current) return;
            const r = e.currentTarget.getBoundingClientRect();
            moveDraw(e.clientX - r.left, e.clientY - r.top);
          }}
          onPointerUp={(e) => {
            try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
            endDraw();
          }}
          onPointerCancel={endDraw}
        />
      </div>
    </div>
  );
}

export default function LeaveSignPage() {
  return (
    <Suspense fallback={<div style={{ padding: 24 }}>Loading…</div>}>
      <SignPadInner />
    </Suspense>
  );
}
