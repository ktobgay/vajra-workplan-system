'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';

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
        <p className="locked-note">
          Shown next to your name on the Daily Work Report's "Prepared by" line when you're the SOD for that day.
        </p>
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
  );
}
