'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { DateField } from '@/components/DateField';
import { PROFILE_FIELDS, type ProfileField } from '@/lib/personProfileFields';

export type FieldDef = Omit<ProfileField, 'type'> & {
  /** Options as value/label pairs (for selects whose stored value differs from the label). */
  choices?: { value: string; label: string }[];
  required?: boolean;
  hidden?: boolean;
  hint?: string;
  type?: ProfileField['type'] | 'number' | 'checkbox';
};

export type Values = Record<string, string | boolean>;

const dayOf = (v: unknown) => (typeof v === 'string' ? v.slice(0, 10) : '');

/** Form values for a record: dates as 'YYYY-MM-DD', missing as ''. */
export function valuesFrom(record: Record<string, any> | null, fields: FieldDef[]): Values {
  const out: Values = {};
  for (const f of fields) {
    const v = record?.[f.key];
    if (f.type === 'checkbox') out[f.key] = !!v;
    else if (f.type === 'date') out[f.key] = dayOf(v);
    else out[f.key] = v === null || v === undefined ? '' : String(v);
  }
  return out;
}

function Field({ f, value, onChange, disabled }: { f: FieldDef; value: string | boolean; onChange: (v: string | boolean) => void; disabled: boolean }) {
  const id = `pf-${f.key}`;
  if (f.type === 'checkbox') {
    return (
      <label className="pm-check" htmlFor={id}>
        <input id={id} type="checkbox" checked={!!value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span>
          {f.label}
          {f.hint && <span className="meta"> — {f.hint}</span>}
        </span>
      </label>
    );
  }
  const str = typeof value === 'string' ? value : '';
  const choices = f.choices ?? f.options?.map((o) => ({ value: o, label: o }));
  return (
    <div className="field pm-field">
      <label htmlFor={id}>
        {f.label}
        {f.required && <span style={{ color: '#b03434' }}> *</span>}
      </label>
      {f.type === 'date' ? (
        <DateField value={str} clearable disabled={disabled} onChange={onChange} placeholder="dd/mm/yyyy" />
      ) : choices ? (
        <select id={id} value={str} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {/* keep an old free-typed value selectable */}
          {str && !choices.some((c) => c.value === str) && <option value={str}>{str}</option>}
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          type={f.type === 'number' ? 'number' : f.type === 'email' ? 'email' : f.type === 'tel' ? 'tel' : 'text'}
          inputMode={f.type === 'number' ? 'decimal' : undefined}
          value={str}
          placeholder={f.placeholder}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {f.hint && <div className="meta">{f.hint}</div>}
    </div>
  );
}

/**
 * Master Data's details popup for one person (worker or management): every
 * field in a 3-column grid, the half photo, and Save. `mainFields` come
 * first (name, designation, category…), then the shared personal details.
 */
export default function PersonModal({
  title,
  subtitle,
  kind,
  record,
  mainFields,
  canEdit,
  onClose,
  onSave,
  footer,
  extra,
}: {
  title: string;
  subtitle?: string;
  kind: 'USER' | 'WORKER' | 'DRIVER';
  /** null = adding someone new. */
  record: (Record<string, any> & { id: string; photoAt?: number | null }) | null;
  /** Can depend on the values being typed (e.g. OT rates only for some categories). */
  mainFields: FieldDef[] | ((values: Values) => FieldDef[]);
  canEdit: boolean;
  onClose: () => void;
  /** Gets only the changed values (all filled values when adding); returns the record id, or null on error. */
  onSave: (changed: Record<string, string | boolean | null>) => Promise<string | null>;
  footer?: ReactNode;
  extra?: ReactNode;
}) {
  const fieldsFor = (v: Values) => (typeof mainFields === 'function' ? mainFields(v) : mainFields);
  const [initial] = useState(() => valuesFrom(record, [...fieldsFor(valuesFrom(record, fieldsFor({}))), ...PROFILE_FIELDS]));
  const [values, setValues] = useState<Values>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(record?.photoAt ? `/api/person-photo?kind=${kind}&id=${record.id}&v=${record.photoAt}` : null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Fields that depend on others (e.g. OT rates by category) come in as `hidden`; re-read on every render.
  const visibleMain = fieldsFor(values).filter((f) => !f.hidden);
  const fields: FieldDef[] = [...visibleMain, ...PROFILE_FIELDS];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [busy, onClose]);

  const missing = fields.filter((f) => f.required && !String(values[f.key] ?? '').trim());

  async function save() {
    setBusy(true);
    setError('');
    const changed: Record<string, string | boolean | null> = {};
    for (const f of [...visibleMain, ...PROFILE_FIELDS]) {
      const v = values[f.key];
      if (record && v === initial[f.key]) continue;
      if (!record && (v === '' || v === false)) continue;
      changed[f.key] = typeof v === 'string' ? v.trim() || null : v;
    }
    try {
      const id = Object.keys(changed).length > 0 || !record ? await onSave(changed) : record.id;
      if (!id) return;
      if (photo) {
        const fd = new FormData();
        fd.append('file', photo);
        const res = await fetch(`/api/person-photo?kind=${kind}&id=${id}`, { method: 'POST', body: fd });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          setError(`Details saved, but the photo wasn't: ${d.error || 'upload failed.'}`);
          return;
        }
      } else if (removePhoto && record) {
        await fetch(`/api/person-photo?kind=${kind}&id=${id}`, { method: 'DELETE' });
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  const set = (key: string) => (v: string | boolean) => setValues((cur) => ({ ...cur, [key]: v }));

  return createPortal(
    <div className="pm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="pm-panel" role="dialog" aria-modal="true" aria-label={title}>
        <div className="pm-head">
          <div>
            <h3 style={{ margin: 0 }}>{title}</h3>
            {subtitle && <div className="meta">{subtitle}</div>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={busy} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="pm-body">
          <div className="pm-top">
            <div className="pm-photo">
              {photoUrl && !removePhoto ? <img src={photoUrl} alt="" /> : <span className="meta">No photo</span>}
              {canEdit && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button type="button" className="link-btn" onClick={() => fileRef.current?.click()}>
                    {photoUrl && !removePhoto ? 'Change' : 'Add half photo'}
                  </button>
                  {photoUrl && !removePhoto && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        setPhoto(null);
                        setRemovePhoto(true);
                      }}
                    >
                      Remove
                    </button>
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setPhoto(f);
                      setRemovePhoto(false);
                      setPhotoUrl(URL.createObjectURL(f));
                    }}
                  />
                </div>
              )}
            </div>
            <div className="pm-grid" style={{ flex: 1 }}>
              {visibleMain.map((f) => (
                <Field key={f.key} f={f} value={values[f.key] ?? ''} onChange={set(f.key)} disabled={!canEdit || busy} />
              ))}
            </div>
          </div>
          {extra}
          <h4 className="pm-section">Personal details</h4>
          <div className="pm-grid">
            {PROFILE_FIELDS.map((f) => (
              <Field key={f.key} f={f} value={values[f.key] ?? ''} onChange={set(f.key)} disabled={!canEdit || busy} />
            ))}
          </div>
        </div>
        <div className="pm-foot">
          {error && (
            <span role="alert" style={{ color: '#b03434', fontSize: 13, marginRight: 'auto' }}>
              {error}
            </span>
          )}
          {!error && <span style={{ marginRight: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>{footer}</span>}
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            {canEdit ? 'Cancel' : 'Close'}
          </button>
          {canEdit && (
            <button type="button" className="btn btn-primary" onClick={save} disabled={busy || missing.length > 0} title={missing.length ? `Fill in: ${missing.map((m) => m.label).join(', ')}` : undefined}>
              {busy ? 'Saving…' : record ? 'Save' : 'Add'}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
