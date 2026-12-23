'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Truck } from 'lucide-react';

type Row = {
  id: string;
  driverName: string;
  vehicle: string | null;
  numberPlate: string | null;
  status: 'DEPLOYED' | 'MAINTENANCE' | 'TOUR' | 'IDLE';
  remarks: string | null;
  sites: string[];
};

const LABEL: Record<Row['status'], string> = { DEPLOYED: 'Deployed', MAINTENANCE: 'Under maintenance', TOUR: 'On tour', IDLE: 'Idle' };
const ORDER: Row['status'][] = ['MAINTENANCE', 'TOUR', 'IDLE', 'DEPLOYED'];
type Mark = 'MAINTENANCE' | 'TOUR' | null;

/**
 * Mechanical's view of the day's vehicles: tick the ones under maintenance
 * (with a remark); anything not deployed and not under maintenance is Idle.
 * Both print as their own table in the Work Distribution PDF. Shown only to
 * the Mechanical head and Admin/Director.
 */
export default function VehicleStatusCard({ distId, locked, refreshKey }: { distId: string; locked: boolean; refreshKey: unknown }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await fetch(`/api/work-distributions/${distId}/vehicles`);
    if (!res.ok) return;
    const d = await res.json();
    setRows(d.vehicles);
    setCanEdit(!!d.canEdit);
  }, [distId]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  async function save(row: Row, status: Mark, remarks: string | null) {
    setBusy(row.id);
    setError('');
    const res = await fetch(`/api/work-distributions/${distId}/vehicles`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ driverVehicleId: row.id, status, remarks }),
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok) setRows(d.vehicles);
    else setError(d.error || 'Could not save.');
    setBusy(null);
  }

  if (!rows || !canEdit || rows.length === 0) return null;
  const count = (s: Row['status']) => rows.filter((r) => r.status === s).length;
  const sorted = [...rows].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const editable = !locked;

  return (
    <div className="card vs-card">
      <button type="button" className="vs-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Truck size={18} aria-hidden="true" />
        <strong>Vehicles today</strong>
        <span className="vs-chips">
          <span className="vs-chip vs-DEPLOYED">{count('DEPLOYED')} deployed</span>
          <span className="vs-chip vs-MAINTENANCE">{count('MAINTENANCE')} under maintenance</span>
          <span className="vs-chip vs-TOUR">{count('TOUR')} on tour</span>
          <span className="vs-chip vs-IDLE">{count('IDLE')} idle</span>
        </span>
        <ChevronDown size={18} className={`vs-caret${open ? ' open' : ''}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="vs-body">
          <p className="meta" style={{ margin: '0 0 10px' }}>
            Mark vehicles that are under maintenance or on tour. Vehicles not on any site and not marked are listed as Idle. They all appear in their
            own table in the Work Distribution export.
          </p>
          {error && <p style={{ color: '#b03434', margin: '0 0 8px' }}>{error}</p>}
          <div className="table-scroll">
            <table className="plan-table vs-table">
              <thead>
                <tr>
                  <th>Vehicle</th>
                  <th>Driver / Operator</th>
                  <th style={{ width: 150 }}>Status</th>
                  <th style={{ width: 190 }}>Mark as</th>
                  <th>Remarks</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.id}>
                    <td>
                      {r.vehicle || '—'}
                      {r.numberPlate && <span className="meta"> ({r.numberPlate})</span>}
                    </td>
                    <td>{r.driverName}</td>
                    <td>
                      <span className={`vs-chip vs-${r.status}`}>{LABEL[r.status]}</span>
                      {r.status === 'DEPLOYED' && r.sites.length > 0 && <div className="meta">{r.sites.join(', ')}</div>}
                    </td>
                    <td>
                      <select
                        value={r.status === 'MAINTENANCE' || r.status === 'TOUR' ? r.status : ''}
                        disabled={!editable || busy === r.id}
                        onChange={(e) => save(r, (e.target.value || null) as Mark, r.remarks)}
                        aria-label="Mark vehicle as"
                      >
                        <option value="">— Not marked —</option>
                        <option value="MAINTENANCE">Under maintenance</option>
                        <option value="TOUR">On tour</option>
                      </select>
                    </td>
                    <td>
                      {r.status === 'MAINTENANCE' || r.status === 'TOUR' ? (
                        <RemarkBox
                          value={r.remarks ?? ''}
                          placeholder={r.status === 'TOUR' ? 'e.g. Phuentsholing, back Monday' : 'e.g. engine repair, back Friday'}
                          disabled={!editable || busy === r.id}
                          onSave={(v) => save(r, r.status as Mark, v)}
                        />
                      ) : (
                        <span className="meta">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function RemarkBox({ value, placeholder, disabled, onSave }: { value: string; placeholder: string; disabled: boolean; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      type="text"
      value={text}
      disabled={disabled}
      maxLength={300}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text.trim() !== value.trim() && onSave(text.trim())}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      aria-label="Remarks"
    />
  );
}
