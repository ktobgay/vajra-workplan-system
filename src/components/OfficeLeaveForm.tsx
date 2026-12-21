'use client';

import { useEffect, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { LEAVE_POLICY } from '@/lib/leavePolicy';
import { toLocalISODate } from '@/lib/format';

type Sup = { id: string; name: string; designation: string; departments: string[] };
type Info = {
  person: { id: string; name: string; eid: string | null; detail: string; department: string; phone: string | null };
  supervisors: Sup[];
  policy: {
    phase: 'OBSERVATION' | 'PROBATION' | 'CONFIRMED' | 'UNKNOWN';
    phaseLabel: string;
    probationEndDate: string | null;
    rows: { type: string; remaining: number | null; pending: number }[];
  };
  users: { id: string; name: string; eid: string | null; designation: string | null }[];
};

const calcDays = (from: string, to: string) => {
  if (!from || !to) return 0;
  const a = new Date(from);
  const b = new Date(to);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b < a) return 0;
  return Math.floor((b.getTime() - a.getTime()) / 86400000) + 1;
};

/**
 * The office leave form, for management (people with logins) only. Workers and
 * drivers apply by scanning their ID card. Same policy checks as the card page.
 */
export default function OfficeLeaveForm({ onClose, onSaved }: { onClose: () => void; onSaved: (serialNo: string | null) => void }) {
  const [userId, setUserId] = useState(''); // '' = me
  const [info, setInfo] = useState<Info | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [leaveType, setLeaveType] = useState('CASUAL_LEAVE');
  const [fromDate, setFromDate] = useState(toLocalISODate(new Date()));
  const [toDate, setToDate] = useState(toLocalISODate(new Date()));
  const [contact, setContact] = useState('');
  const [reason, setReason] = useState('');
  const [supervisorId, setSupervisorId] = useState('');
  const [emergency, setEmergency] = useState(false);
  const [emergencyReason, setEmergencyReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [hasSig, setHasSig] = useState(false);

  useEffect(() => {
    setInfo(null);
    setLoadErr('');
    setSupervisorId('');
    fetch(`/api/daily-attendance/leave?form=${encodeURIComponent(userId)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Could not open the form.');
        setInfo(d);
        setContact(d.person.phone || '');
      })
      .catch((e) => setLoadErr(e.message));
  }, [userId]);

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return [(e.clientX - r.left) * (560 / r.width), (e.clientY - r.top) * (160 / r.height)] as const;
  }
  function clearSig() {
    const c = canvasRef.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setHasSig(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!info) return;
    if (!hasSig) return setErr('Please sign in the box.');
    setSaving(true);
    setErr('');
    try {
      const res = await fetch('/api/daily-attendance/leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: info.person.id,
          leaveType,
          fromDate,
          toDate,
          applicantContact: contact,
          reason,
          supervisorId: supervisorId || null,
          applicantSignature: canvasRef.current?.toDataURL('image/png') ?? null,
          emergencyOverride: emergency,
          overrideReason: emergency ? emergencyReason : '',
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return setErr(d.error || 'Could not submit the leave.');
      onSaved(d.serialNo ?? null);
    } finally {
      setSaving(false);
    }
  }

  const label: React.CSSProperties = { fontSize: 12, fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 4 };
  const policy = info?.policy;

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={submit} style={{ maxWidth: 620, width: '100%', maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileText size={18} /> Leave Application
          </h3>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
        </div>
        <div className="meta" style={{ fontSize: 12 }}>For management staff. Workers and drivers apply by scanning the QR on their ID card.</div>

        {info && info.users.length > 0 && (
          <label style={label}>
            Applying for
            <select value={userId || info.person.id} onChange={(e) => setUserId(e.target.value)}>
              {info.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                  {u.eid ? ` (${u.eid})` : ''}
                  {u.designation ? ` · ${u.designation}` : ''}
                </option>
              ))}
            </select>
          </label>
        )}

        {loadErr && <div style={{ color: '#b91c1c', fontSize: 13 }}>{loadErr}</div>}
        {!info && !loadErr && <div className="meta">Loading…</div>}

        {info && (
          <>
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, fontSize: 12.5 }}>
              <b>{info.person.name}</b>
              <span className="meta"> · {[info.person.eid, info.person.detail, info.person.department].filter(Boolean).join(' · ')}</span>
              {policy && policy.phase !== 'UNKNOWN' && (
                <div style={{ marginTop: 4, color: policy.phase === 'CONFIRMED' ? '#166534' : '#92400e' }}>
                  <b>{policy.phaseLabel}</b>
                  {policy.phase === 'CONFIRMED'
                    ? ' · Casual Leave is used before Earned Leave or Leave Without Pay.'
                    : ` · Until ${policy.probationEndDate}, only Leave Without Pay unless it is an emergency.`}
                </div>
              )}
            </div>

            <label style={label}>
              Type of leave
              <select value={leaveType} onChange={(e) => setLeaveType(e.target.value)}>
                {LEAVE_POLICY.map((p) => {
                  const row = policy?.rows.find((r) => r.type === p.type);
                  return (
                    <option key={p.type} value={p.type}>
                      {p.label} ({p.entitlementLabel}){policy?.phase !== 'UNKNOWN' && row && row.remaining !== null ? ` · ${row.remaining}d left` : ''}
                    </option>
                  );
                })}
              </select>
              <span style={{ fontWeight: 400, color: '#6b7280' }}>{LEAVE_POLICY.find((p) => p.type === leaveType)?.condition}</span>
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) auto', gap: 10, alignItems: 'end' }}>
              <label style={label}>
                From
                <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} required style={{ width: '100%', minWidth: 0 }} />
              </label>
              <label style={label}>
                To
                <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} required style={{ width: '100%', minWidth: 0 }} />
              </label>
              <div style={{ padding: '9px 12px', background: '#f0fdf4', borderRadius: 8, fontSize: 12, fontWeight: 700, color: '#166534' }}>{calcDays(fromDate, toDate)}d</div>
            </div>

            <label style={label}>
              Contact no.
              <input type="text" value={contact} onChange={(e) => setContact(e.target.value)} placeholder="17xxxxxx" />
            </label>

            {info.supervisors.length === 1 ? (
              <div style={label}>
                Supervisor / Department Head
                <div style={{ padding: 9, borderRadius: 8, border: '1px solid #bbf7d0', background: '#f0fdf4', fontWeight: 400 }}>
                  <b>{info.supervisors[0].name}</b> ({info.supervisors[0].designation})
                  {info.supervisors[0].departments.length ? ` · ${info.supervisors[0].departments.join(', ')}` : ''}
                </div>
              </div>
            ) : (
              <label style={label}>
                Supervisor / Department Head
                <select value={supervisorId} onChange={(e) => setSupervisorId(e.target.value)} required>
                  <option value="">-- Choose --</option>
                  {info.supervisors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.designation}){s.departments.length ? ` · ${s.departments.join(', ')}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label style={label}>
              Reason for leave
              <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} required />
            </label>

            <label style={{ fontSize: 12, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <input type="checkbox" checked={emergency} onChange={(e) => setEmergency(e.target.checked)} style={{ width: 'auto', marginTop: 2 }} />
              <span>
                <b>Emergency</b> — ask GM/HRAD to allow this leave even though the leave policy doesn&apos;t (first 6 months, or Casual Leave not used yet).
              </span>
            </label>
            {emergency && (
              <label style={label}>
                What is the emergency?
                <input type="text" value={emergencyReason} onChange={(e) => setEmergencyReason(e.target.value)} required minLength={5} />
              </label>
            )}

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                <span>Signature of {info.person.name}</span>
                <button type="button" className="btn btn-secondary" onClick={clearSig} style={{ padding: '3px 10px', fontSize: 11 }}>Clear</button>
              </div>
              <canvas
                ref={canvasRef}
                width={560}
                height={160}
                aria-label="Signature box"
                style={{ width: '100%', height: 160, border: '1px dashed #9ca3af', borderRadius: 8, background: '#fafafa', touchAction: 'none', cursor: 'crosshair' }}
                onPointerDown={(e) => {
                  const ctx = e.currentTarget.getContext('2d');
                  if (!ctx) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const [x, y] = point(e);
                  drawingRef.current = true;
                  ctx.strokeStyle = '#111827';
                  ctx.fillStyle = '#111827';
                  ctx.lineWidth = 2.5;
                  ctx.lineCap = 'round';
                  ctx.beginPath();
                  ctx.arc(x, y, 1.4, 0, Math.PI * 2);
                  ctx.fill();
                  ctx.beginPath();
                  ctx.moveTo(x, y);
                  setHasSig(true);
                }}
                onPointerMove={(e) => {
                  if (!drawingRef.current) return;
                  const ctx = e.currentTarget.getContext('2d');
                  const [x, y] = point(e);
                  ctx?.lineTo(x, y);
                  ctx?.stroke();
                }}
                onPointerUp={(e) => {
                  try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  } catch {}
                  drawingRef.current = false;
                }}
                onPointerCancel={() => {
                  drawingRef.current = false;
                }}
              />
            </div>

            {err && <div style={{ color: '#b91c1c', fontSize: 13 }}>{err}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Submitting…' : 'Submit Leave Application'}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
