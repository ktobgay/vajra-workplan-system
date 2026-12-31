'use client';

// VCSC-2: the drawings a sender adds to a work item, and the materials and
// vehicles its receiver plans.

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Paperclip, X } from 'lucide-react';
import { Combobox } from '@/components/Combobox';
import { DRAWING_MAX_BYTES, type WeeklyExtras } from '@/lib/weeklyPlanShared';

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.dwg,.dxf';
const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Uploads one by one; returns what went wrong, naming the file. */
export async function uploadDrawings(itemPath: string, files: File[]): Promise<string | null> {
  const problems: string[] = [];
  for (const f of files) {
    if (f.size > DRAWING_MAX_BYTES) {
      problems.push(`${f.name}: too big (10 MB at most).`);
      continue;
    }
    const body = new FormData();
    body.append('file', f);
    const res = await fetch(`${itemPath}/drawings`, { method: 'POST', body }).catch(() => null);
    if (!res?.ok) problems.push(`${f.name}: ${(await res?.json().catch(() => null))?.error || 'could not be uploaded.'}`);
  }
  return problems.length ? `Drawing not added. ${problems.join(' ')}` : null;
}

/** The drawings box of the add / edit form: files wait here until the item is saved. */
export function DrawingsField({ files, onChange }: { files: File[]; onChange: (f: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="field wk-span-2">
      <label>Drawings (optional)</label>
      <div className="wk-files">
        <input ref={input} type="file" hidden multiple accept={ACCEPT} aria-label="Drawings" onChange={(e) => { onChange([...files, ...Array.from(e.target.files ?? [])]); e.target.value = ''; }} />
        <button type="button" className="btn btn-secondary" onClick={() => input.current?.click()}>
          <Paperclip size={15} aria-hidden /> Add drawings
        </button>
        {files.length === 0 && <span className="meta">PDF, photo, DWG or DXF, up to 10 MB each</span>}
        {files.map((f, i) => (
          <span key={i} className="wk-chip">
            {f.name} <span className="meta">{sizeText(f.size)}</span>
            <button type="button" aria-label={`Leave out ${f.name}`} onClick={() => onChange(files.filter((_, x) => x !== i))}>
              <X size={13} />
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Table cell: open a drawing; the sender also adds and removes them. */
export function DrawingsCell({ itemPath, drawings, canChange, onDone }: { itemPath: string; drawings: WeeklyExtras['drawings']; canChange: boolean; onDone: (error: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const run = async (job: () => Promise<string | null>) => {
    setBusy(true);
    const err = await job();
    setBusy(false);
    onDone(err);
  };
  const remove = (d: WeeklyExtras['drawings'][number]) => {
    if (!confirm(`Remove the drawing "${d.fileName}"?`)) return;
    run(async () => {
      const res = await fetch(`${itemPath}/drawings/${d.id}`, { method: 'DELETE' }).catch(() => null);
      return res?.ok ? null : (await res?.json().catch(() => null))?.error || 'Could not remove the drawing.';
    });
  };
  if (!canChange && drawings.length === 0) return <span className="meta">—</span>;
  return (
    <div className="wk-cell-list">
      {drawings.map((d) => (
        <span key={d.id} className="wk-drawing">
          <a href={`${itemPath}/drawings/${d.id}`} target="_blank" rel="noreferrer" title={`${d.fileName} (${sizeText(d.size)})`}>
            {d.fileName}
          </a>
          {canChange && (
            <button type="button" disabled={busy} aria-label={`Remove ${d.fileName}`} title="Remove" onClick={() => remove(d)}>
              <X size={13} />
            </button>
          )}
        </span>
      ))}
      {canChange && (
        <>
          <input ref={input} type="file" hidden multiple accept={ACCEPT} aria-label="Drawings" onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) run(() => uploadDrawings(itemPath, files)); }} />
          <button type="button" className="link-btn" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? 'Working…' : '+ Add drawing'}
          </button>
        </>
      )}
    </div>
  );
}

type MaterialOption = { id: string; code: string | null; name: string; specification: string | null; unit: string | null; store: string; free: number | null };
type Options = { materials: MaterialOption[]; vehicles: { id: string; label: string }[] };
const materialName = (m: { name: string; specification: string | null }) => (m.specification ? `${m.name} — ${m.specification}` : m.name);

/** Table cell: what is planned; the receiver opens the list to change it. */
export function ResourcesCell({ itemPath, title, planned, canPlan, onSaved }: { itemPath: string; title: string; planned: Pick<WeeklyExtras, 'materials' | 'vehicles'>; canPlan: boolean; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const empty = planned.materials.length + planned.vehicles.length === 0;
  if (!canPlan && empty) return <span className="meta">—</span>;
  return (
    <div className="wk-cell-list">
      {planned.materials.map((m) => (
        <span key={m.toolId}>
          {materialName(m)} <strong>× {m.quantity}{m.unit ? ` ${m.unit}` : ''}</strong>
        </span>
      ))}
      {planned.vehicles.map((v) => (
        <span key={v.id}>{v.label}</span>
      ))}
      {canPlan && (
        <button type="button" className="link-btn" onClick={() => setOpen(true)}>
          {empty ? '+ Plan materials & vehicles' : 'Change'}
        </button>
      )}
      {open && <ResourcesPopup itemPath={itemPath} title={title} planned={planned} onClose={() => setOpen(false)} onSaved={onSaved} />}
    </div>
  );
}

function ResourcesPopup({ itemPath, title, planned, onClose, onSaved }: { itemPath: string; title: string; planned: Pick<WeeklyExtras, 'materials' | 'vehicles'>; onClose: () => void; onSaved: () => void }) {
  const [options, setOptions] = useState<Options | null>(null);
  const [materials, setMaterials] = useState(planned.materials.map((m) => ({ ...m, quantity: String(m.quantity) })));
  const [vehicles, setVehicles] = useState(planned.vehicles);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/weekly-plans/resources')
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setOptions)
      .catch(() => setError('Could not load the materials and vehicles. Close this and try again.'));
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !(e.target instanceof HTMLInputElement) && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const left = (options?.materials ?? []).filter((o) => !materials.some((m) => m.toolId === o.id));
  const stores = Array.from(new Set(left.map((o) => o.store))).sort();
  const freeVehicles = (options?.vehicles ?? []).filter((o) => !vehicles.some((v) => v.id === o.id));
  const bad = materials.some((m) => !(Number(m.quantity) >= 1));

  async function save() {
    setBusy(true);
    setError('');
    const res = await fetch(`${itemPath}/resources`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ materials: materials.map((m) => ({ toolId: m.toolId, quantity: Number(m.quantity) })), vehicleIds: vehicles.map((v) => v.id) }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setError((await res?.json().catch(() => null))?.error || 'Could not save.');
    onClose();
    onSaved();
  }

  return createPortal(
    <div className="pm-backdrop">
      <div className="pm-panel wk-plan-popup" role="dialog" aria-modal="true" aria-label="Plan materials and vehicles">
        <div className="pm-head">
          <div>
            <h3 style={{ margin: 0 }}>Plan materials &amp; vehicles</h3>
            <div className="meta">{title}</div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={busy} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="pm-body">
          <div className="field">
            <label>Materials</label>
            <Combobox
              sections={stores.map((s) => ({ label: s, options: left.filter((o) => o.store === s) }))}
              value=""
              onSelect={(id) => {
                const o = left.find((x) => x.id === id);
                if (o) setMaterials([...materials, { toolId: o.id, quantity: '1', code: o.code, name: o.name, specification: o.specification, unit: o.unit }]);
              }}
              getLabel={(o) => `${o.code ? `${o.code} · ` : ''}${materialName(o)}${o.free != null ? ` (${o.free}${o.unit ? ` ${o.unit}` : ''} in store)` : ''}`}
              getSearchText={(o) => `${o.code ?? ''} ${o.name} ${o.specification ?? ''} ${o.store}`}
              placeholder={options ? 'Search a material to add…' : 'Loading…'}
              emptyText={options ? 'No material matches that search.' : 'Loading…'}
            />
          </div>
          {materials.map((m) => {
            const free = options?.materials.find((o) => o.id === m.toolId)?.free;
            return (
              <div key={m.toolId} className="wk-plan-line">
                <div>
                  {materialName(m)}
                  {free != null && Number(m.quantity) > free && <div className="wk-short">Only {free}{m.unit ? ` ${m.unit}` : ''} in store now</div>}
                </div>
                <input inputMode="numeric" aria-label={`Quantity of ${m.name}`} value={m.quantity} onChange={(e) => setMaterials(materials.map((x) => (x.toolId === m.toolId ? { ...x, quantity: e.target.value.replace(/\D/g, '').slice(0, 7) } : x)))} />
                <span className="meta">{m.unit}</span>
                <button type="button" className="icon-btn" aria-label={`Remove ${m.name}`} title="Remove" onClick={() => setMaterials(materials.filter((x) => x.toolId !== m.toolId))}>
                  <X size={15} />
                </button>
              </div>
            );
          })}
          <div className="field" style={{ marginTop: 18 }}>
            <label>Drivers &amp; vehicles</label>
            <Combobox
              sections={[{ label: '', options: freeVehicles }]}
              value=""
              onSelect={(id) => {
                const o = freeVehicles.find((x) => x.id === id);
                if (o) setVehicles([...vehicles, o]);
              }}
              getLabel={(o) => o.label}
              getSearchText={(o) => o.label}
              placeholder={options ? 'Search a driver or vehicle to add…' : 'Loading…'}
              emptyText={options ? 'No driver or vehicle matches that search.' : 'Loading…'}
            />
          </div>
          <div className="wk-files">
            {vehicles.map((v) => (
              <span key={v.id} className="wk-chip">
                {v.label}
                <button type="button" aria-label={`Remove ${v.label}`} onClick={() => setVehicles(vehicles.filter((x) => x.id !== v.id))}>
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
          <p className="meta" style={{ margin: '14px 0 0' }}>
            This is a plan. Request the materials and vehicles in Work Distribution on the day.
          </p>
        </div>
        <div className="pm-foot">
          {error && (
            <span role="alert" style={{ color: '#b03434', fontSize: 13, marginRight: 'auto' }}>
              {error}
            </span>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || bad || !options} title={bad ? 'Every material needs a quantity' : undefined}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
