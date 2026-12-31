'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { Bell, Camera, CameraOff, CheckCircle2, Clock, Printer, QrCode, RefreshCw, XCircle } from 'lucide-react';
import { toLocalISODate } from '@/lib/format';
import { LEAVE_POLICY, leaveTypeLabel, WORKER_LEAVE } from '@/lib/leavePolicy';

type LeaveType = string;
type Policy = {
  workerLeave: boolean; // MSW, OJT, foreign workers and assistants: Day / Long / Without Pay only
  phase: 'OBSERVATION' | 'PROBATION' | 'CONFIRMED' | 'UNKNOWN';
  phaseLabel: string;
  probationEndDate: string | null;
  rows: { type: string; label: string; entitlementLabel: string; condition: string; accrued: number | null; used: number; pending: number; remaining: number | null }[];
};
type PersonInfo = {
  kind: 'USER' | 'WORKER' | 'DRIVER';
  id: string;
  name: string;
  detail: string;
  department: string;
  hasPhone?: boolean;
  eid: string | null;
};
type SupOpt = { id: string; name: string; designation: string; departments: string[] };

// The scanned ID-card code, remembered on this phone.
const STORAGE_KEY = 'vajra_self_leave_card';

function calcDays(from: string, to: string) {
  if (!from || !to) return 0;
  const a = new Date(from);
  const b = new Date(to);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b < a) return 0;
  return Math.floor((b.getTime() - a.getTime()) / 86400000) + 1;
}

export default function SelfApplyLeavePage() {
  const [tab, setTab] = useState<'apply' | 'status'>('apply');
  const [person, setPerson] = useState<PersonInfo | null>(null);
  const [cardCode, setCardCode] = useState('');
  const [supervisors, setSupervisors] = useState<SupOpt[]>([]);
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [askedEmergency, setEmergency] = useState(false);
  const [emergencyReason, setEmergencyReason] = useState('');
  const [leaves, setLeaves] = useState<any[]>([]);
  const [loadingPerson, setLoadingPerson] = useState(false);
  const [scanErr, setScanErr] = useState('');

  // Camera QR Scanner
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  // Form fields
  const [pickedType, setLeaveType] = useState<LeaveType>('');
  const [fromDate, setFromDate] = useState(toLocalISODate(new Date()));
  const [toDate, setToDate] = useState(toLocalISODate(new Date()));
  const [contact, setContact] = useState('');
  const [reason, setReason] = useState('');
  const [supervisorId, setSupervisorId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formMsg, setFormMsg] = useState('');

  // Signature canvas
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [hasSig, setHasSig] = useState(false);

  // Notification permission & Portal QR (client-only state to avoid SSR hydration mismatch)
  const [showNotifBtn, setShowNotifBtn] = useState(false);
  const [portalQrUrl, setPortalQrUrl] = useState('');
  const [showPortalQr, setShowPortalQr] = useState(false);
  const [kioskMode, setKioskMode] = useState(false);
  const [kioskBanner, setKioskBanner] = useState('');
  const prevStatusMapRef = useRef<Record<string, string>>({});

  const stopCamera = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setScanning(false);
  }, []);

  const loadPersonData = useCallback(async (code: string, silent = false) => {
    if (!silent) setLoadingPerson(true);
    setScanErr('');
    try {
      const res = await fetch(`/api/apply-leave?code=${encodeURIComponent(code)}`);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!silent) setScanErr(d.error || 'Could not identify employee.');
        return false;
      }
      setCardCode(code);
      setPerson(d.person);
      setSupervisors(d.supervisors || []);
      setPolicy(d.policy || null);
      if (!silent) setSupervisorId(d.supervisors?.length === 1 ? d.supervisors[0].id : '');
      const nextLeaves = d.leaves || [];
      setLeaves(nextLeaves);
      try {
        localStorage.setItem(STORAGE_KEY, code);
      } catch {}

      // Fire browser notification if any leave status changed while open
      if (silent && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        for (const lv of nextLeaves) {
          const prev = prevStatusMapRef.current[lv.id];
          if (prev && prev !== lv.finalStatus && lv.finalStatus !== 'PENDING') {
            new Notification('Vajra Leave Update', {
              body:
                lv.finalStatus === 'APPROVED'
                  ? `Your leave (${lv.approvedDays || lv.totalDays}d) has been APPROVED.`
                  : `Your leave request was NOT APPROVED.`,
            });
          }
        }
      }
      const nextMap: Record<string, string> = {};
      for (const lv of nextLeaves) nextMap[lv.id] = lv.finalStatus;
      prevStatusMapRef.current = nextMap;
      return true;
    } finally {
      if (!silent) setLoadingPerson(false);
    }
  }, []);

  useEffect(() => {
    if (typeof Notification !== 'undefined') {
      setShowNotifBtn(Notification.permission !== 'granted');
    }
    void QRCode.toDataURL(`${window.location.origin}/apply-leave`, { width: 260, margin: 1 })
      .then(setPortalQrUrl)
      .catch(() => {});
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) void loadPersonData(saved);
    } catch {}
    return () => stopCamera();
  }, [loadPersonData, stopCamera]);

  // Poll live status every 10s when person is identified
  useEffect(() => {
    if (!person) return;
    const t = setInterval(() => {
      void loadPersonData(cardCode, true);
    }, 10000);
    return () => clearInterval(t);
  }, [person, cardCode, loadPersonData]);

  async function startCamera() {
    setScanErr('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanErr('Camera not supported on this browser. Please try another phone or browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setScanning(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
        const scanCanvas = document.createElement('canvas');
        const ctx = scanCanvas.getContext('2d', { willReadFrequently: true });
        const tick = () => {
          const v = videoRef.current;
          if (!v || !streamRef.current) return;
          if (v.readyState >= 2 && v.videoWidth > 0 && ctx) {
            scanCanvas.width = v.videoWidth;
            scanCanvas.height = v.videoHeight;
            ctx.drawImage(v, 0, 0, scanCanvas.width, scanCanvas.height);
            const img = ctx.getImageData(0, 0, scanCanvas.width, scanCanvas.height);
            const qr = jsQR(img.data, img.width, img.height);
            if (qr?.data) {
              stopCamera();
              void loadPersonData(qr.data);
              return;
            }
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }, 100);
    } catch {
      setScanErr('The camera is blocked or unavailable. Allow camera access in your browser and try again.');
      stopCamera();
    }
  }

  function startDraw(x: number, y: number) {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    drawingRef.current = true;
    ctx.strokeStyle = '#111827';
    ctx.fillStyle = '#111827';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x, y, 1.4, 0, Math.PI * 2);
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
  function clearSig() {
    const c = canvasRef.current;
    if (!c) return;
    c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setHasSig(false);
  }

  async function requestNotif() {
    if (typeof Notification === 'undefined') return;
    const res = await Notification.requestPermission();
    setShowNotifBtn(res !== 'granted');
  }

  // Clears everything about the last person, so the next one on a shared
  // tablet doesn't start with their details.
  function forgetPerson() {
    setPerson(null);
    setCardCode('');
    setLeaves([]);
    setSupervisorId('');
    setContact('');
    setReason('');
    setFormMsg('');
    setHasSig(false);
    setTab('apply');
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
  }

  // The person on the card decides which types there are; another person's pick doesn't carry over.
  const leaveTypes: { type: string; label: string; entitlementLabel: string; condition: string }[] = policy?.workerLeave ? WORKER_LEAVE : LEAVE_POLICY;
  const leaveType = leaveTypes.some((t) => t.type === pickedType) ? pickedType : policy?.workerLeave ? 'DAY_LEAVE' : 'CASUAL_LEAVE';
  const emergency = askedEmergency && !policy?.workerLeave;

  async function submitLeave(e: React.FormEvent) {
    e.preventDefault();
    if (!person) return;
    setFormMsg('');
    setSubmitting(true);
    try {
      const sig = hasSig && canvasRef.current ? canvasRef.current.toDataURL('image/png') : null;
      const res = await fetch('/api/apply-leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: cardCode,
          leaveType,
          fromDate,
          toDate,
          applicantContact: contact,
          reason,
          supervisorId: supervisorId || null,
          applicantSignature: sig,
          emergencyOverride: emergency,
          overrideReason: emergency ? emergencyReason : '',
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormMsg(d.error || 'Failed to submit leave.');
        return;
      }
      setReason('');
      setEmergency(false);
      setEmergencyReason('');
      clearSig();
      if (kioskMode) {
        setKioskBanner(`✓ Leave submitted for ${person.name}! Ready for next employee.`);
        forgetPerson();
        return;
      }
      setFormMsg('Leave request submitted! Sent to Supervisor.');
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        void requestNotif();
      }
      await loadPersonData(cardCode, true);
      setTab('status');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f3f5f2', padding: 14, fontFamily: 'Arial, sans-serif' }}>
      <div style={{ maxWidth: 560, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Header */}
        <div style={{ background: '#1b3a24', color: '#fff', padding: '14px 16px', borderRadius: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>Vajra Self-Service Leave</div>
            <div style={{ fontSize: 11.5, opacity: 0.85 }}>Scan ID Card QR · Apply &amp; Track Approval</div>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button
              type="button"
              onClick={() => setKioskMode((v) => !v)}
              style={{
                background: kioskMode ? '#dcfce7' : 'rgba(255,255,255,0.15)',
                color: kioskMode ? '#166534' : '#fff',
                border: '1px solid rgba(255,255,255,0.3)',
                borderRadius: 8,
                padding: '6px 9px',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
              }}
              title="Enable on a shared tablet so it resets after each employee submits"
            >
              {kioskMode ? 'Kiosk: ON' : 'Kiosk: OFF'}
            </button>
            {showNotifBtn && (
              <button type="button" onClick={requestNotif} style={{ background: '#f59e0b', color: '#111827', border: 0, borderRadius: 8, padding: '6px 10px', fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Bell size={13} /> Enable Alerts
              </button>
            )}
          </div>
        </div>

        {/* Tabs */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button
            type="button"
            onClick={() => setTab('apply')}
            style={{
              padding: '10px',
              borderRadius: 10,
              border: 0,
              fontWeight: 700,
              background: tab === 'apply' ? '#1b3a24' : '#ffffff',
              color: tab === 'apply' ? '#ffffff' : '#374151',
              cursor: 'pointer',
            }}
          >
            Apply Leave
          </button>
          <button
            type="button"
            onClick={() => setTab('status')}
            style={{
              padding: '10px',
              borderRadius: 10,
              border: 0,
              fontWeight: 700,
              background: tab === 'status' ? '#1b3a24' : '#ffffff',
              color: tab === 'status' ? '#ffffff' : '#374151',
              cursor: 'pointer',
            }}
          >
            Check My Status {leaves.length ? `(${leaves.length})` : ''}
          </button>
        </div>

        {/* Identity Card / QR Scan */}
        {kioskBanner && (
          <div style={{ background: '#dcfce7', color: '#166534', padding: '10px 14px', borderRadius: 10, fontSize: 13, fontWeight: 700 }}>
            {kioskBanner}
          </div>
        )}
        <div style={{ background: '#ffffff', padding: 14, borderRadius: 12, boxShadow: '0 2px 8px rgba(0,0,0,0.05)' }}>
          {!person ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Step 1: Verify Your Identity</div>
              <button
                type="button"
                onClick={scanning ? stopCamera : startCamera}
                style={{ padding: '12px', borderRadius: 10, border: 0, background: scanning ? '#dc2626' : '#1b3a24', color: '#fff', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
              >
                {scanning ? <><CameraOff size={18} /> Stop Camera</> : <><Camera size={18} /> Scan My ID Card QR</>}
              </button>

              {scanning && (
                <video ref={videoRef} playsInline muted style={{ width: '100%', borderRadius: 10, background: '#000', maxHeight: 260, objectFit: 'cover' }} />
              )}
              {scanErr && <div style={{ color: '#b91c1c', fontSize: 12.5 }}>{scanErr}</div>}
              {loadingPerson && <div style={{ fontSize: 12.5, color: '#4b5563' }}>Loading your details…</div>}
            </div>
          ) : (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#166534' }}>✓ VERIFIED EMPLOYEE</div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{person.name}</div>
                <div style={{ fontSize: 12, color: '#4b5563' }}>
                  {person.detail || 'Staff'}{person.department ? ` · ${person.department}` : ''}
                  {person.eid ? ` · EID: ${person.eid}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={forgetPerson}
                style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid #d1d5db', background: '#fff', fontSize: 12 }}
              >
                Switch User
              </button>
            </div>
          )}
        </div>

        {/* Apply Leave Form */}
        {person && tab === 'apply' && (
          <form onSubmit={submitLeave} style={{ background: '#ffffff', padding: 16, borderRadius: 12, boxShadow: '0 2px 8px rgba(0,0,0,0.05)', display: 'flex', flexDirection: 'column', gap: 12 }}>
            {formMsg && <div style={{ padding: 10, borderRadius: 8, background: '#f0fdf4', color: '#166534', fontSize: 13, fontWeight: 600 }}>{formMsg}</div>}

            <label style={{ fontSize: 12, fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 4 }}>
              Type of Leave
              <select value={leaveType} onChange={(e) => setLeaveType(e.target.value as LeaveType)} style={{ padding: 9, borderRadius: 8, border: '1px solid #d1d5db' }}>
                {leaveTypes.map((p) => {
                  const row = policy?.rows.find((r) => r.type === p.type);
                  return (
                    <option key={p.type} value={p.type}>
                      {p.label} ({p.entitlementLabel}){policy && policy.phase !== 'UNKNOWN' && row && row.remaining !== null ? ` · ${row.remaining}d left` : ''}
                    </option>
                  );
                })}
              </select>
              <span style={{ fontWeight: 400, color: '#6b7280' }}>{leaveTypes.find((p) => p.type === leaveType)?.condition}</span>
            </label>

            {policy && !policy.workerLeave && policy.phase !== 'UNKNOWN' && (
              <div style={{ padding: 10, borderRadius: 8, fontSize: 12, background: policy.phase === 'CONFIRMED' ? '#f0fdf4' : '#fffbeb', color: policy.phase === 'CONFIRMED' ? '#166534' : '#92400e' }}>
                <b>{policy.phaseLabel}</b>
                {policy.phase === 'CONFIRMED'
                  ? ' · Casual Leave is used before Earned Leave or Leave Without Pay.'
                  : ` · Until ${policy.probationEndDate}, only Leave Without Pay can be taken unless it is an emergency.`}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8, alignItems: 'end' }}>
              <label style={{ fontSize: 12, fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 4 }}>
                From Date
                <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} required style={{ padding: 8, borderRadius: 8, border: '1px solid #d1d5db' }} />
              </label>
              <label style={{ fontSize: 12, fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 4 }}>
                To Date
                <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} required style={{ padding: 8, borderRadius: 8, border: '1px solid #d1d5db' }} />
              </label>
              <div style={{ padding: '9px 10px', background: '#f0fdf4', borderRadius: 8, fontSize: 12, fontWeight: 700, color: '#166534' }}>
                {calcDays(fromDate, toDate)}d
              </div>
            </div>

            <label style={{ fontSize: 12, fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 4 }}>
              Phone / Contact No.
              <input type="text" placeholder={person.hasPhone ? 'Leave blank to use your number on file' : '17xxxxxx'} value={contact} onChange={(e) => setContact(e.target.value)} style={{ padding: 9, borderRadius: 8, border: '1px solid #d1d5db' }} />
            </label>

            {supervisors.length === 1 ? (
              <div style={{ fontSize: 12, fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 4 }}>
                Dedicated Supervisor / Department Head
                <div style={{ padding: 9, borderRadius: 8, border: '1px solid #bbf7d0', background: '#f0fdf4', fontSize: 14, fontWeight: 400 }}>
                  <b>{supervisors[0].name}</b> ({supervisors[0].designation}){supervisors[0].departments.length ? ` · ${supervisors[0].departments.join(', ')}` : ''}
                </div>
              </div>
            ) : (
              <label style={{ fontSize: 12, fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 4 }}>
                Select Your Supervisor / Head
                <select value={supervisorId} onChange={(e) => setSupervisorId(e.target.value)} required style={{ padding: 9, borderRadius: 8, border: '1px solid #d1d5db' }}>
                  <option value="">-- Choose Supervisor --</option>
                  {supervisors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.designation}){s.departments.length ? ` · ${s.departments.join(', ')}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {!policy?.workerLeave && (
              <label style={{ fontSize: 12, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <input type="checkbox" checked={emergency} onChange={(e) => setEmergency(e.target.checked)} style={{ marginTop: 2 }} />
                <span>
                  <b>Emergency</b> — ask GM/HRAD to allow this leave even though the leave policy doesn&apos;t (first 6 months, or Casual Leave not used yet).
                </span>
              </label>
            )}
            {emergency && (
              <label style={{ fontSize: 12, fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 4 }}>
                What is the emergency?
                <input type="text" value={emergencyReason} onChange={(e) => setEmergencyReason(e.target.value)} required minLength={5} style={{ padding: 9, borderRadius: 8, border: '1px solid #d1d5db' }} />
              </label>
            )}

            <label style={{ fontSize: 12, fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 4 }}>
              Reason for Leave
              <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} required placeholder="Write reason…" style={{ padding: 9, borderRadius: 8, border: '1px solid #d1d5db' }} />
            </label>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                <span>Your Signature</span>
                <button type="button" onClick={clearSig} style={{ padding: '3px 8px', fontSize: 11, borderRadius: 6, border: '1px solid #d1d5db', background: '#fff' }}>Clear</button>
              </div>
              <canvas
                ref={canvasRef}
                width={500}
                height={150}
                style={{ width: '100%', height: 150, border: '1px dashed #9ca3af', borderRadius: 8, background: '#fafafa', touchAction: 'none' }}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const r = e.currentTarget.getBoundingClientRect();
                  startDraw((e.clientX - r.left) * (500 / r.width), (e.clientY - r.top) * (150 / r.height));
                }}
                onPointerMove={(e) => {
                  if (!drawingRef.current) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  moveDraw((e.clientX - r.left) * (500 / r.width), (e.clientY - r.top) * (150 / r.height));
                }}
                onPointerUp={(e) => {
                  try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
                  drawingRef.current = false;
                }}
                onPointerCancel={() => { drawingRef.current = false; }}
              />
            </div>

            <button type="submit" disabled={submitting} style={{ padding: 12, borderRadius: 10, border: 0, background: '#1b3a24', color: '#fff', fontWeight: 700, fontSize: 14 }}>
              {submitting ? 'Submitting…' : 'Submit Leave Application'}
            </button>
          </form>
        )}

        {/* Check Status Tab */}
        {person && tab === 'status' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <b style={{ fontSize: 14 }}>My Leave Requests</b>
              <button
                type="button"
                onClick={() => void loadPersonData(cardCode)}
                style={{ padding: '5px 10px', borderRadius: 8, border: '1px solid #d1d5db', background: '#fff', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <RefreshCw size={12} /> Refresh
              </button>
            </div>
            {leaves.length === 0 ? (
              <div style={{ background: '#fff', padding: 20, borderRadius: 12, textAlign: 'center', color: '#6b7280', fontSize: 13 }}>
                No leave applications found yet.
              </div>
            ) : (
              leaves.map((lv) => (
                <div key={lv.id} style={{ background: '#fff', padding: 14, borderRadius: 12, boxShadow: '0 2px 8px rgba(0,0,0,0.05)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <b>
                      {leaveTypeLabel(lv.leaveType, policy?.workerLeave)}
                      {lv.serialNo && <span style={{ fontWeight: 400, color: '#6b7280', fontSize: 11.5 }}> · {lv.serialNo}</span>}
                    </b>
                    {lv.finalStatus === 'APPROVED' && (
                      <span style={{ background: '#dcfce7', color: '#166534', padding: '3px 9px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <CheckCircle2 size={13} /> Approved ({lv.approvedDays || lv.totalDays}d)
                      </span>
                    )}
                    {lv.finalStatus === 'NOT_APPROVED' && (
                      <span style={{ background: '#fee2e2', color: '#b91c1c', padding: '3px 9px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <XCircle size={13} /> Not Approved
                      </span>
                    )}
                    {lv.finalStatus === 'PENDING' && (
                      <span style={{ background: '#fef3c7', color: '#92400e', padding: '3px 9px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Clock size={13} /> {lv.supervisorStatus === 'PENDING' ? 'Waiting Supervisor' : 'Waiting GM/HRAD'}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12.5, color: '#374151' }}>
                    <b>Requested:</b> {lv.fromDate} → {lv.toDate} ({lv.totalDays}d)
                    {lv.approvedDays && lv.approvedDays !== lv.totalDays && (
                      <span style={{ color: '#b45309', fontWeight: 700 }}> · Approved: {lv.approvedFromDate} → {lv.approvedToDate} ({lv.approvedDays}d)</span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: '#4b5563' }}><b>Supervisor:</b> {lv.supervisorName} ({lv.supervisorStatus})</div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Portal QR Card (for scanning or printing) */}
        <div style={{ background: '#ffffff', padding: 12, borderRadius: 12, boxShadow: '0 2px 8px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: '#1b3a24' }}>Self-Service Leave Portal QR</span>
            <button
              type="button"
              onClick={() => setShowPortalQr((v) => !v)}
              style={{ padding: '5px 10px', borderRadius: 8, border: '1px solid #d1d5db', background: '#fff', fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}
            >
              <QrCode size={13} /> {showPortalQr ? 'Hide QR' : 'Show / Print QR'}
            </button>
          </div>
          {showPortalQr && portalQrUrl && (
            <div style={{ marginTop: 12, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
              <img src={portalQrUrl} alt="Self-Leave Portal QR" style={{ width: 220, height: 220, border: '1px solid #e5e7eb', borderRadius: 10, padding: 6, background: '#fff' }} />
              <button
                type="button"
                onClick={() => window.print()}
                style={{ padding: '7px 14px', borderRadius: 8, border: 0, background: '#1b3a24', color: '#fff', fontSize: 12, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
              >
                <Printer size={13} /> Print QR
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
