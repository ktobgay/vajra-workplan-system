'use client';

import { useEffect, useMemo, useState } from 'react';
import { Camera } from 'lucide-react';
import { DateField } from '@/components/DateField';
import { Chips, DeleteButton, ErrorCard, fmtDate, qty } from './shared';

type Status = 'PENDING' | 'ORDERED' | 'RECEIVED' | 'REJECTED';
export type MaterialRequestRow = {
  id: string;
  itemName: string;
  specification: string | null;
  quantity: number;
  unit: string | null;
  purpose: string | null;
  siteLocation: string | null;
  neededBy: string | null;
  photoType: string | null;
  status: Status;
  storeRemark: string | null;
  orgNode: { name: string } | null;
  requestedById: string;
  requestedBy: { name: string };
  handledBy: { name: string } | null;
  createdAt: string;
  updatedAt: string;
};

const STATUS_LABEL: Record<Status, string> = { PENDING: 'Pending', ORDERED: 'Ordered', RECEIVED: 'Received', REJECTED: 'Rejected' };
const STATUS_STYLE: Record<Status, { fg: string; bg: string }> = {
  PENDING: { fg: '#8a4b00', bg: '#fce6c4' },
  ORDERED: { fg: '#1d4f91', bg: '#dce8f8' },
  RECEIVED: { fg: '#1b5e20', bg: '#d7edd8' },
  REJECTED: { fg: '#8e1b1b', bg: '#f8d7d7' },
};

/** Shrinks a picture to at most 1280px on its long side as JPEG, so uploads stay small. */
async function downscale(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res) => c.toBlob((b) => res(b ?? file), 'image/jpeg', 0.82));
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Requests for materials that aren't in stock. Heads raise them (with an
 * optional picture); the Store & Procurement head sees all of them and marks
 * each Ordered / Received / Rejected with a remark.
 */
export function MaterialRequestsPanel({ onChange }: { onChange?: () => void }) {
  const [rows, setRows] = useState<MaterialRequestRow[] | null>(null);
  const [isStore, setIsStore] = useState(false);
  const [units, setUnits] = useState<{ id: string; name: string }[]>([]);
  const [filter, setFilter] = useState<Status | 'OPEN' | 'ALL'>('OPEN');
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [viewPhoto, setViewPhoto] = useState('');

  const load = async () => {
    const res = await fetch('/api/material-requests');
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(d.error || 'Could not load material requests.');
      setRows([]);
      return;
    }
    setRows(d.rows);
    setIsStore(d.isStore);
    setUnits(d.units);
  };
  useEffect(() => {
    load();
  }, []);

  const counts = useMemo(() => {
    const c: Record<string, number> = { OPEN: 0, ALL: rows?.length ?? 0, PENDING: 0, ORDERED: 0, RECEIVED: 0, REJECTED: 0 };
    for (const r of rows ?? []) {
      c[r.status]++;
      if (r.status === 'PENDING' || r.status === 'ORDERED') c.OPEN++;
    }
    return c;
  }, [rows]);

  const visible = (rows ?? []).filter((r) => (filter === 'ALL' ? true : filter === 'OPEN' ? r.status === 'PENDING' || r.status === 'ORDERED' : r.status === filter));

  async function send(id: string, fields: Record<string, string>, method: 'PATCH' | 'DELETE' = 'PATCH') {
    setError('');
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    const res = await fetch(`/api/material-requests/${id}`, method === 'PATCH' ? { method, body: fd } : { method });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Something went wrong.');
    }
    await load();
    onChange?.();
  }

  if (rows === null) return <p>Loading…</p>;

  return (
    <div>
      <div className="store-toolbar">
        <Chips
          value={filter}
          onChange={setFilter}
          options={[
            { key: 'OPEN', label: 'Open', count: counts.OPEN },
            { key: 'PENDING', label: 'Pending', count: counts.PENDING },
            { key: 'ORDERED', label: 'Ordered', count: counts.ORDERED },
            { key: 'RECEIVED', label: 'Received', count: counts.RECEIVED },
            { key: 'REJECTED', label: 'Rejected', count: counts.REJECTED },
            { key: 'ALL', label: 'All', count: counts.ALL },
          ]}
        />
        <span style={{ flex: 1 }} />
        <button className="btn btn-primary" type="button" onClick={() => setShowForm((v) => !v)}>
          {showForm ? 'Close form' : '+ Request materials'}
        </button>
      </div>

      {showForm && (
        <NewRequestForm
          units={units}
          onDone={async () => {
            setShowForm(false);
            setFilter('OPEN');
            await load();
            onChange?.();
          }}
        />
      )}
      <ErrorCard msg={error} />

      {visible.length === 0 && (
        <div className="card meta">{isStore ? 'No material requests here.' : 'You have no material requests here. Use “Request materials” to ask the store for something that isn’t in stock.'}</div>
      )}

      {visible.length > 0 && (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-scroll">
            <table className="plan-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Material</th>
                  <th>Qty</th>
                  <th>Needed for</th>
                  <th>Requested by</th>
                  <th>Photo</th>
                  <th>Status</th>
                  <th>Store remark</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <RequestRow key={r.id} r={r} isStore={isStore} onSend={send} onPhoto={setViewPhoto} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {viewPhoto && (
        <div
          onClick={() => setViewPhoto('')}
          style={{ position: 'fixed', inset: 0, background: 'rgba(10,20,12,.72)', display: 'grid', placeItems: 'center', zIndex: 1000, cursor: 'zoom-out', padding: 20 }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={viewPhoto} alt="Material" style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 12, background: '#fff' }} />
        </div>
      )}
    </div>
  );
}

function RequestRow({
  r,
  isStore,
  onSend,
  onPhoto,
}: {
  r: MaterialRequestRow;
  isStore: boolean;
  onSend: (id: string, f: Record<string, string>, m?: 'PATCH' | 'DELETE') => Promise<void>;
  onPhoto: (url: string) => void;
}) {
  const [status, setStatus] = useState<Status>(r.status);
  const [remark, setRemark] = useState(r.storeRemark ?? '');
  const dirty = status !== r.status || remark !== (r.storeRemark ?? '');
  const photoUrl = r.photoType ? `/api/material-requests/${r.id}/photo?v=${encodeURIComponent(r.updatedAt)}` : '';
  const st = STATUS_STYLE[r.status];

  return (
    <tr>
      <td style={{ whiteSpace: 'nowrap' }}>
        {fmtDate(r.createdAt)}
        {r.neededBy && <div className="meta">Needed by {fmtDate(r.neededBy)}</div>}
      </td>
      <td>
        <strong>{r.itemName}</strong>
        {r.specification && <div className="meta">{r.specification}</div>}
      </td>
      <td style={{ whiteSpace: 'nowrap' }}>{qty(r.quantity, r.unit)}</td>
      <td style={{ maxWidth: 260 }}>
        {r.purpose || <span className="meta">—</span>}
        {r.siteLocation && <div className="meta">Site: {r.siteLocation}</div>}
      </td>
      <td>
        {r.requestedBy.name}
        {r.orgNode && <div className="meta">{r.orgNode.name}</div>}
      </td>
      <td>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {photoUrl ? <img src={photoUrl} alt={r.itemName} className="mr-photo-thumb" onClick={() => onPhoto(photoUrl)} /> : <span className="meta">—</span>}
      </td>
      <td>
        {isStore ? (
          <select value={status} onChange={(e) => setStatus(e.target.value as Status)} style={{ minWidth: 110 }}>
            {(Object.keys(STATUS_LABEL) as Status[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        ) : (
          <span className="stock-badge" style={{ color: st.fg, background: st.bg }}>
            {STATUS_LABEL[r.status]}
          </span>
        )}
        {r.handledBy && <div className="meta">by {r.handledBy.name}</div>}
      </td>
      <td style={{ minWidth: 180 }}>
        {isStore ? (
          <input type="text" value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="e.g. ordered from supplier, expected Friday" style={{ width: '100%' }} />
        ) : (
          r.storeRemark || <span className="meta">—</span>
        )}
      </td>
      <td style={{ whiteSpace: 'nowrap' }}>
        {isStore && (
          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <button className="btn btn-primary" type="button" disabled={!dirty} onClick={() => onSend(r.id, { status, storeRemark: remark })}>
              Save
            </button>
            <DeleteButton
              title="Delete this request"
              onClick={() => {
                if (confirm(`Delete the request for ${r.itemName}? This cannot be undone.`)) onSend(r.id, {}, 'DELETE');
              }}
            />
          </span>
        )}
        {!isStore && r.status === 'PENDING' && (
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() => {
              if (confirm(`Withdraw the request for ${r.itemName}?`)) onSend(r.id, {}, 'DELETE');
            }}
          >
            Withdraw
          </button>
        )}
      </td>
    </tr>
  );
}

type Line = { key: number; itemName: string; specification: string; quantity: string; unit: string; photo: Blob | null; preview: string };
const blankLine = (): Line => ({ key: Date.now() + Math.random(), itemName: '', specification: '', quantity: '', unit: '', photo: null, preview: '' });

/**
 * Request several materials in one go: what they're for / where / by when is
 * shared, then one row per material (each with its own optional picture).
 * Each row becomes its own request so the store can order, receive or reject
 * them separately.
 */
function NewRequestForm({ units, onDone }: { units: { id: string; name: string }[]; onDone: () => void }) {
  const [f, setF] = useState({ purpose: '', siteLocation: '', neededBy: '', orgNodeId: units[0]?.id ?? '' });
  const [lines, setLines] = useState<Line[]>(() => [blankLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const removeLine = (key: number) =>
    setLines((ls) => {
      const gone = ls.find((l) => l.key === key);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      const rest = ls.filter((l) => l.key !== key);
      return rest.length ? rest : [blankLine()];
    });

  async function pickPhoto(key: number, file: File | undefined) {
    const cur = lines.find((l) => l.key === key);
    if (cur?.preview) URL.revokeObjectURL(cur.preview);
    if (!file) return setLine(key, { photo: null, preview: '' });
    const small = await downscale(file);
    if (small.size > 2 * 1024 * 1024) {
      setError('That picture is too large even after shrinking (max 2 MB).');
      return;
    }
    setError('');
    setLine(key, { photo: small, preview: URL.createObjectURL(small) });
  }

  // Rows left completely empty are ignored; a started row must be complete.
  const filled = lines.filter((l) => l.itemName.trim() || l.quantity || l.specification.trim() || l.photo);
  const incomplete = filled.filter((l) => !l.itemName.trim() || !(Number(l.quantity) > 0));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (filled.length === 0 || incomplete.length) return;
    setBusy(true);
    setError('');
    const failed: Line[] = [];
    const errors: string[] = [];
    for (const l of filled) {
      const fd = new FormData();
      for (const [k, v] of Object.entries(f)) fd.append(k, v);
      fd.append('itemName', l.itemName);
      fd.append('specification', l.specification);
      fd.append('quantity', l.quantity);
      fd.append('unit', l.unit);
      if (l.photo) fd.append('photo', l.photo, 'photo.jpg');
      const res = await fetch('/api/material-requests', { method: 'POST', body: fd });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        failed.push(l);
        errors.push(`${l.itemName}: ${d.error || 'could not send'}`);
      } else if (l.preview) URL.revokeObjectURL(l.preview);
    }
    setBusy(false);
    if (failed.length === 0) return onDone();
    setLines(failed);
    setError(`${filled.length - failed.length} sent. Not sent — ${errors.join(' · ')}`);
  }

  return (
    <form className="card" onSubmit={submit}>
      <h3 style={{ marginTop: 0 }}>Request materials that aren’t in stock</h3>
      <p className="meta" style={{ marginTop: -6 }}>
        Fill in where and when once, then add a row for each material. Each row goes to the store as its own request.
      </p>

      <div className="form-grid">
        <label>
          Site / location
          <input type="text" value={f.siteLocation} onChange={set('siteLocation')} placeholder="e.g. VCSC-2" />
        </label>
        <label>
          Needed by
          <DateField value={f.neededBy} onChange={(v) => setF((p) => ({ ...p, neededBy: v }))} clearable />
        </label>
        {units.length > 1 && (
          <label>
            For unit
            <select value={f.orgNodeId} onChange={set('orgNodeId')}>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label style={{ gridColumn: '1 / -1' }}>
          Details / what it’s for
          <textarea rows={2} value={f.purpose} onChange={set('purpose')} placeholder="Where it will be used, brand or quality required, anything the store should know" />
        </label>
      </div>

      <div className="mr-lines-head">
        <strong>Materials</strong>
        <span className="meta">
          {filled.length} item{filled.length === 1 ? '' : 's'}
        </span>
      </div>
      <div className="table-scroll">
        <table className="plan-table mr-lines">
          <thead>
            <tr>
              <th style={{ width: 36 }}>Sl</th>
              <th style={{ minWidth: 200 }}>Material / item name *</th>
              <th style={{ minWidth: 160 }}>Specification / size</th>
              <th style={{ width: 96 }}>Qty *</th>
              <th style={{ width: 110 }}>Unit</th>
              <th style={{ width: 120 }}>Picture</th>
              <th style={{ width: 44 }} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const bad = incomplete.includes(l);
              return (
                <tr key={l.key}>
                  <td>{i + 1}</td>
                  <td>
                    <input
                      type="text"
                      value={l.itemName}
                      onChange={(e) => setLine(l.key, { itemName: e.target.value })}
                      placeholder="e.g. PVC pipe"
                      style={{ width: '100%', borderColor: bad && !l.itemName.trim() ? 'var(--danger)' : undefined }}
                    />
                  </td>
                  <td>
                    <input type="text" value={l.specification} onChange={(e) => setLine(l.key, { specification: e.target.value })} placeholder="e.g. 4 inch" style={{ width: '100%' }} />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={l.quantity}
                      onChange={(e) => setLine(l.key, { quantity: e.target.value })}
                      style={{ width: '100%', borderColor: bad && !(Number(l.quantity) > 0) ? 'var(--danger)' : undefined }}
                    />
                  </td>
                  <td>
                    <input type="text" value={l.unit} onChange={(e) => setLine(l.key, { unit: e.target.value })} placeholder="nos, m, kg…" style={{ width: '100%' }} />
                  </td>
                  <td>
                    {l.preview ? (
                      <span className="mr-line-photo">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={l.preview} alt="" />
                        <button type="button" className="link-btn" onClick={() => pickPhoto(l.key, undefined)}>
                          Remove
                        </button>
                      </span>
                    ) : (
                      <label className="mr-photo-pick">
                        <Camera size={15} /> Add
                        <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => pickPhoto(l.key, e.target.files?.[0])} />
                      </label>
                    )}
                  </td>
                  <td>
                    <DeleteButton title="Remove this row" onClick={() => removeLine(l.key)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button type="button" className="btn btn-secondary" style={{ marginTop: 10 }} onClick={() => setLines((ls) => [...ls, blankLine()])}>
        + Add another item
      </button>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 16, flexWrap: 'wrap' }}>
        <button className="btn btn-primary" type="submit" disabled={busy || filled.length === 0 || incomplete.length > 0}>
          {busy ? 'Sending…' : `Send ${filled.length || ''} request${filled.length === 1 ? '' : 's'} to store`}
        </button>
        {incomplete.length > 0 && <span className="meta">Each row needs a name and a quantity.</span>}
      </div>
      <div style={{ marginTop: 10 }}>
        <ErrorCard msg={error} />
      </div>
    </form>
  );
}
