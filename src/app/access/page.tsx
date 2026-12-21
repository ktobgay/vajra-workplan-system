'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { FEATURES, featureByKey } from '@/lib/features';

type Setting = 'normal' | 'allow' | 'block';
type Person = {
  id: string;
  name: string;
  eid: string | null;
  email: string;
  designation: string | null;
  systemRole: 'ADMIN' | 'DIRECTOR' | 'STAFF';
  active: boolean;
  settings: number;
};
type Row = { key: string; normally: boolean; setting: Setting; changedBy: string | null; changedAt: string | null };

const ROLE_LABEL = { ADMIN: 'Admin', DIRECTOR: 'Director', STAFF: 'Staff' } as const;
const SETTINGS: { value: Setting; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'allow', label: 'Allow' },
  { value: 'block', label: 'Block' },
];

function Access({ yes }: { yes: boolean }) {
  return (
    <span style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', color: yes ? 'var(--color-primary-green)' : 'var(--text-muted)' }}>
      {yes ? '✓ Has access' : '— No access'}
    </span>
  );
}

export default function AccessControlPage() {
  const { data: session } = useSession();
  const isAdmin = (session?.user as any)?.role === 'ADMIN';

  const [people, setPeople] = useState<Person[]>([]);
  const [search, setSearch] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const loadPeople = useCallback(async () => {
    const res = await fetch('/api/access');
    const d = await res.json().catch(() => null);
    if (!res.ok) return setError(d?.error || 'Could not load users.');
    setPeople(d);
  }, []);

  const loadPerson = useCallback(async (id: string) => {
    setRows(null);
    const res = await fetch(`/api/access?userId=${encodeURIComponent(id)}`);
    const d = await res.json().catch(() => null);
    if (!res.ok) return setError(d?.error || 'Could not load this person.');
    setRows(d.features);
  }, []);

  useEffect(() => {
    if (isAdmin) loadPeople();
  }, [isAdmin, loadPeople]);

  useEffect(() => {
    if (selected) loadPerson(selected);
  }, [selected, loadPerson]);

  async function change(key: string, setting: Setting) {
    if (!selected || !rows) return;
    setError('');
    setNote('');
    setSaving(key);
    const res = await fetch('/api/access', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: selected, feature: key, setting }),
    });
    setSaving(null);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Could not save.');
      return;
    }
    setNote(`Saved. It reaches ${person?.name ?? 'them'} within about a minute.`);
    await Promise.all([loadPerson(selected), loadPeople()]);
  }

  async function resetAll() {
    if (!selected || !rows) return;
    const changed = rows.filter((r) => r.setting !== 'normal');
    if (changed.length === 0) return;
    if (!confirm(`Put all ${changed.length} setting(s) for ${person?.name} back to Normal?`)) return;
    for (const r of changed) {
      await fetch('/api/access', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: selected, feature: r.key, setting: 'normal' }),
      });
    }
    setNote('All back to Normal.');
    await Promise.all([loadPerson(selected), loadPeople()]);
  }

  const person = people.find((p) => p.id === selected) ?? null;
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return people.filter(
      (p) =>
        (!onlyChanged || p.settings > 0) &&
        (!q || p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q) || (p.eid || '').toLowerCase().includes(q) || (p.designation || '').toLowerCase().includes(q))
    );
  }, [people, search, onlyChanged]);

  const groups = useMemo(() => {
    const out: { kind: string; group: string; keys: string[] }[] = [];
    for (const f of FEATURES) {
      const kind = f.kind === 'page' ? 'Pages' : 'Actions';
      let g = out.find((x) => x.group === f.group && x.kind === kind);
      if (!g) out.push((g = { kind, group: f.group, keys: [] }));
      g.keys.push(f.key);
    }
    return out;
  }, []);

  if (!isAdmin) {
    return <div className="card">Only Admin (IT Officer) accounts can open Access Control.</div>;
  }

  const byKey = new Map((rows ?? []).map((r) => [r.key, r]));
  const changedCount = rows?.filter((r) => r.setting !== 'normal').length ?? 0;

  return (
    <div className="wide-page">
      <h1>Access Control</h1>
      <p style={{ color: 'var(--text-muted)', marginTop: -6, maxWidth: 820 }}>
        Everyone starts on <strong>Normal</strong>: the usual rules for their role and the units they head. <strong>Allow</strong> gives a person a page or
        action anyway; <strong>Block</strong> takes it away. Changes reach the person within about a minute.
      </p>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 280px) minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
        <div className="card" style={{ padding: 12 }}>
          <input placeholder="Search name, EID, email…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: '100%', marginBottom: 8 }} />
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, color: 'var(--text-muted)', marginBottom: 8 }}>
            <input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} /> Only people with changes
          </label>
          <div style={{ maxHeight: '65vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
            {shown.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelected(p.id);
                  setNote('');
                  setError('');
                }}
                style={{
                  textAlign: 'left',
                  border: 0,
                  borderRadius: 8,
                  padding: '8px 10px',
                  cursor: 'pointer',
                  background: p.id === selected ? 'var(--color-neutral-sand)' : 'transparent',
                  opacity: p.active ? 1 : 0.55,
                }}
              >
                <div style={{ fontWeight: 600, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span>{p.name}</span>
                  {p.settings > 0 && (
                    <span title="Settings changed from Normal" style={{ fontSize: 11, background: 'var(--color-warm-gold)', color: '#fff', borderRadius: 10, padding: '1px 7px' }}>
                      {p.settings}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {ROLE_LABEL[p.systemRole]}
                  {p.designation ? ` · ${p.designation}` : ''}
                  {p.active ? '' : ' · deactivated'}
                </div>
              </button>
            ))}
            {shown.length === 0 && <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>No one matches.</p>}
          </div>
        </div>

        <div>
          {!person && <div className="card">Pick a person on the left to see and change what they can use.</div>}
          {person && (
            <div className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <h2 style={{ margin: 0 }}>{person.name}</h2>
                  <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                    {ROLE_LABEL[person.systemRole]}
                    {person.eid ? ` · ${person.eid}` : ''} · {person.email}
                  </div>
                </div>
                {changedCount > 0 && (
                  <button className="btn btn-secondary" type="button" onClick={resetAll}>
                    Put all back to Normal ({changedCount})
                  </button>
                )}
              </div>
              {person.systemRole === 'ADMIN' && (
                <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>Admin accounts always keep Access Control itself, so nobody gets locked out.</p>
              )}
              {error && <p style={{ color: 'var(--danger)', fontSize: 13 }}>{error}</p>}
              {note && <p style={{ color: 'var(--color-primary-green)', fontSize: 13 }}>{note}</p>}

              {!rows && <p>Loading…</p>}
              {rows &&
                groups.map((g, i) => (
                  <div key={g.kind + g.group} style={{ marginTop: 18 }}>
                    {(i === 0 || groups[i - 1].kind !== g.kind) && <h3 style={{ marginBottom: 4 }}>{g.kind}</h3>}
                    <div style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden' }}>
                      <div style={{ background: 'var(--bg-subtle)', padding: '8px 12px', fontSize: 12, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase', color: 'var(--text-muted)' }}>{g.group}</div>
                      {g.keys.map((key) => {
                        const f = featureByKey.get(key)!;
                        const r = byKey.get(key);
                        if (!r) return null;
                        const result = r.setting === 'normal' ? r.normally : r.setting === 'allow';
                        return (
                          <div key={key} style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px', alignItems: 'center', padding: '10px 12px', borderTop: '1px solid var(--border)', background: r.setting === 'normal' ? undefined : 'rgba(199, 147, 65, 0.07)' }}>
                            <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                              <div style={{ fontWeight: 600 }}>{f.label}</div>
                              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                Normally: {f.normally}
                                {f.allowGives ? ` Allow: ${f.allowGives}` : ''}
                              </div>
                              {r.setting !== 'normal' && r.changedBy && (
                                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                  Set by {r.changedBy}
                                  {r.changedAt ? ` on ${new Date(r.changedAt).toLocaleDateString()}` : ''}
                                </div>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                              <span style={{ fontSize: 12, color: 'var(--text-muted)', width: 112 }}>
                                Normally <Access yes={r.normally} />
                              </span>
                              <div className="scope-toggle" role="radiogroup" aria-label={`${f.label} setting`}>
                                {SETTINGS.map((s) => (
                                  <button
                                    key={s.value}
                                    type="button"
                                    role="radio"
                                    aria-checked={r.setting === s.value}
                                    disabled={saving === key}
                                    className={r.setting === s.value ? 'is-active' : ''}
                                    style={
                                      r.setting === s.value && s.value === 'block'
                                        ? { background: 'var(--danger)' }
                                        : r.setting === s.value && s.value === 'normal'
                                        ? { background: 'var(--text-muted)' }
                                        : undefined
                                    }
                                    onClick={() => r.setting !== s.value && change(key, s.value)}
                                  >
                                    {s.label}
                                  </button>
                                ))}
                              </div>
                              <span style={{ fontSize: 12, color: 'var(--text-muted)', width: 112 }}>
                                Now <Access yes={result} />
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
