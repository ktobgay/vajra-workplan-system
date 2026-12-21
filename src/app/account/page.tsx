'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import { LEAVE_TYPE_LABELS } from '@/lib/leavePolicy';

export default function AccountPage() {
  const { data: session } = useSession();
  const userId = (session?.user as any)?.id;

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const [signatureUrl, setSignatureUrl] = useState<string | null>(null);
  const [signatureFile, setSignatureFile] = useState<File | null>(null);
  const [signatureError, setSignatureError] = useState('');
  const [uploadingSignature, setUploadingSignature] = useState(false);

  useEffect(() => {
    fetch('/api/account/signature')
      .then((r) => r.json())
      .then((d) => setSignatureUrl(d.signatureUrl || null));
  }, []);

  async function uploadSignature() {
    if (!signatureFile) return;
    setSignatureError('');
    setUploadingSignature(true);
    const formData = new FormData();
    formData.append('file', signatureFile);
    const res = await fetch('/api/account/signature', { method: 'POST', body: formData });
    setUploadingSignature(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setSignatureError(d.error || 'Failed to upload signature.');
      return;
    }
    const d = await res.json();
    setSignatureUrl(d.signatureUrl);
    setSignatureFile(null);
  }

  async function removeSignature() {
    setSignatureError('');
    const res = await fetch('/api/account/signature', { method: 'DELETE' });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setSignatureError(d.error || 'Failed to remove signature.');
      return;
    }
    setSignatureUrl(null);
  }

  if (!session?.user) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSaved(false);
    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('New password must be different from the current password.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setSaving(true);
    const res = await fetch(`/api/users/${userId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, password: newPassword }),
    });
    setSaving(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to change password.');
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
    <MyLeaveProfile />
    <div style={{ maxWidth: 420 }}>
      <div className="card">
        <form onSubmit={submit}>
          <div className="field">
            <label>Current Password</label>
            <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
          </div>
          <div className="field">
            <label>New Password</label>
            <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
          </div>
          <div className="field">
            <label>Confirm New Password</label>
            <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
          </div>
          {error && <p style={{ color: '#b03434', fontSize: 13 }}>{error}</p>}
          <button className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving…' : saved ? 'Saved ✓' : 'Change Password'}
          </button>
        </form>
      </div>

      <div className="card">
        <h3>E-Signature</h3>
        {signatureUrl && (
          <div style={{ marginBottom: 10 }}>
            <img src={signatureUrl} alt="Your signature" style={{ height: 50, background: '#fff', border: '1px solid var(--border)', borderRadius: 6, padding: 4 }} />
          </div>
        )}
        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setSignatureFile(e.target.files?.[0] || null)} />
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <button className="btn btn-primary" disabled={!signatureFile || uploadingSignature} onClick={uploadSignature} type="button">
            {uploadingSignature ? 'Uploading…' : signatureUrl ? 'Replace signature' : 'Upload signature'}
          </button>
          {signatureUrl && (
            <button className="btn btn-secondary" onClick={removeSignature} type="button">
              Remove
            </button>
          )}
        </div>
        {signatureError && <p style={{ color: '#b03434', fontSize: 13, marginTop: 8 }}>{signatureError}</p>}
      </div>
    </div>
    </div>
  );
}

/** The signed-in person's own service stage, attendance and leave under the leave policy. */
function MyLeaveProfile() {
  const [p, setP] = useState<any | null>(null);
  useEffect(() => {
    fetch('/api/account/profile')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setP(d?.profile ?? null))
      .catch(() => setP(null));
  }, []);
  if (!p) return null;
  const lb = p.leaveBalance;
  const a = p.attendance || {};
  return (
    <div className="card" style={{ maxWidth: 900, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 style={{ margin: 0 }}>{p.name}</h3>
          <div className="meta">{[p.eid, p.designation, p.department].filter(Boolean).join(' · ')}</div>
        </div>
        <Link href="/daily-attendance/leave" className="btn btn-secondary" style={{ fontSize: 12 }}>
          Leave page
        </Link>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, fontSize: 12.5, background: '#f8fafc', padding: 12, borderRadius: 8, border: '1px solid #e2e8f0' }}>
        <div><span className="meta">Joining date</span><br /><b>{p.joiningDate || 'Not set'}</b></div>
        <div><span className="meta">Service stage</span><br /><b>{lb?.phaseLabel || '—'}</b></div>
        <div><span className="meta">Attendance this year</span><br /><b>{a.PRESENT ?? 0} Present · {a.LATE_PRESENT ?? 0} Late · {a.LEAVE ?? 0} Leave</b></div>
      </div>
      {lb && (
        <div className="table-scroll">
          <table className="plan-table">
            <thead>
              <tr>
                <th>Leave type</th>
                <th>Entitlement</th>
                <th>Earned so far</th>
                <th>Used</th>
                <th>Waiting</th>
                <th>Left</th>
              </tr>
            </thead>
            <tbody>
              {lb.rows.map((r: any) => (
                <tr key={r.type}>
                  <td><b>{r.label}</b><div className="meta" style={{ fontSize: 11 }}>{r.condition}</div></td>
                  <td className="meta">{r.entitlementLabel}</td>
                  <td>{r.accrued === null ? 'As approved' : `${r.accrued}d`}</td>
                  <td>{r.used}d</td>
                  <td style={{ color: r.pending > 0 ? '#b45309' : undefined }}>{r.pending}d</td>
                  <td><b style={{ color: r.remaining === null ? '#4b5563' : r.remaining > 0 ? '#166534' : '#b91c1c' }}>{r.remaining === null ? '—' : `${r.remaining}d`}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {p.leaves?.length > 0 && (
        <div className="table-scroll">
          <table className="plan-table">
            <thead>
              <tr>
                <th>Serial No</th>
                <th>Type</th>
                <th>Dates</th>
                <th>Days</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {p.leaves.map((lv: any) => (
                <tr key={lv.id}>
                  <td style={{ fontFamily: 'monospace', fontSize: 11.5 }}>{lv.serialNo || '—'}</td>
                  <td><b>{LEAVE_TYPE_LABELS[lv.leaveType] || lv.leaveType}</b></td>
                  <td>{lv.fromDate} → {lv.toDate}</td>
                  <td>{lv.approvedDays ?? lv.totalDays}d</td>
                  <td><b style={{ color: lv.finalStatus === 'APPROVED' ? '#15803d' : lv.finalStatus === 'NOT_APPROVED' ? '#b91c1c' : '#b45309' }}>{lv.finalStatus}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
