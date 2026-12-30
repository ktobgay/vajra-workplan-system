'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { DeleteButton, fmtDate, money, qty } from '@/components/store/shared';
import { amountOf, sizeLabel, type SafetyMovementRow } from '@/lib/safetyStoreTypes';

/** Excel and PDF of one of the Safety Store's lists (see /api/safety-store/export). */
export function DownloadButtons({ params, disabled }: { params: Record<string, string>; disabled?: boolean }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  async function get(format: 'xlsx' | 'pdf') {
    setBusy(format);
    setError('');
    try {
      const res = await fetch(`/api/safety-store/export?${new URLSearchParams({ ...params, format })}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Download failed.');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || `safety-store.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy('');
  }
  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      {(['xlsx', 'pdf'] as const).map((f) => (
        <button key={f} type="button" className="btn btn-secondary" disabled={!!busy || disabled} onClick={() => get(f)}>
          <Download size={15} /> {busy === f ? 'Preparing…' : f === 'pdf' ? 'PDF' : 'Excel'}
        </button>
      ))}
      {error && <span className="meta" style={{ color: 'var(--danger)' }}>{error}</span>}
    </span>
  );
}

/** Deletes one receive or issue entry after asking. Returns an error to show, '' if done, null if cancelled. */
export async function deleteEntry(m: SafetyMovementRow): Promise<string | null> {
  const what = `${m.quantity} × ${m.description}${m.size ? ` (${m.size})` : ''}`;
  if (!confirm(m.kind === 'ISSUE' ? `Delete this issue to ${m.personName}?\n\n${what} goes back into the store.` : `Delete this receipt?\n\n${what} comes out of the store.`)) return null;
  const res = await fetch(`/api/safety-store/movements/${m.id}`, { method: 'DELETE' }).catch(() => null);
  if (res?.ok) return '';
  return (await res?.json().catch(() => ({})))?.error || 'Could not delete.';
}

/** Date, description, size, qty, rate, amount and remarks, with who it went to if asked. */
export function EntryTable({ rows, person, empty, onDelete }: { rows: SafetyMovementRow[]; person?: boolean; empty: string; onDelete: (m: SafetyMovementRow) => void }) {
  return (
    <div className="table-scroll">
      <table className="plan-table">
        <thead>
          <tr>
            <th>Date</th>
            {person && <th>Issued to</th>}
            <th>Description</th>
            <th>Size</th>
            <th style={{ textAlign: 'right' }}>Qty</th>
            <th style={{ textAlign: 'right' }}>Rate</th>
            <th style={{ textAlign: 'right' }}>Amount</th>
            <th>Remarks</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(m.date)}</td>
              {person && (
                <td>
                  {m.personName}
                  {m.personDetail && <div className="meta">{m.personDetail}</div>}
                </td>
              )}
              <td>{m.description}</td>
              <td>{sizeLabel(m.size)}</td>
              <td style={{ textAlign: 'right' }}>{qty(m.quantity)}</td>
              <td style={{ textAlign: 'right' }}>{money(m.rate)}</td>
              <td style={{ textAlign: 'right' }}>{money(amountOf(m.quantity, m.rate))}</td>
              <td>{m.remarks}</td>
              <td>
                <DeleteButton title={`Delete this entry (saved by ${m.createdBy || 'unknown'})`} onClick={() => onDelete(m)} />
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={person ? 9 : 8} className="meta">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
