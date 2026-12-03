'use client';

import { useCallback, useEffect, useState } from 'react';
import { toLocalISODate } from '@/lib/format';

type Status = 'PRESENT' | 'ABSENT' | 'LEAVE';
type Person = { id: string; name: string; detail: string | null; longLeave: boolean; status: Status };
type Data = {
  canMark: boolean;
  sods: string[];
  management: Person[];
  msw: Person[];
  ojt: Person[];
  technicians: Person[];
  otherWorkers: Person[];
  drivers: Person[];
};
type Kind = 'WORKER' | 'DRIVER' | 'USER';

const OPTIONS: { value: Status; label: string; color: string }[] = [
  { value: 'PRESENT', label: 'Present', color: '#2e7d32' },
  { value: 'ABSENT', label: 'Absent', color: '#b03434' },
  { value: 'LEAVE', label: 'Leave', color: '#c77d0a' },
];

const SECTIONS: { key: 'management' | 'technicians' | 'msw' | 'ojt' | 'drivers' | 'otherWorkers'; title: string; kind: Kind }[] = [
  { key: 'management', title: 'Management', kind: 'USER' },
  { key: 'technicians', title: 'Technicians', kind: 'WORKER' },
  { key: 'msw', title: 'MSW', kind: 'WORKER' },
  { key: 'ojt', title: 'OJT', kind: 'WORKER' },
  { key: 'drivers', title: 'Drivers & Operators', kind: 'DRIVER' },
  { key: 'otherWorkers', title: 'Other Workers', kind: 'WORKER' },
];

export default function DailyAttendancePage() {
  const [date, setDate] = useState(toLocalISODate(new Date()));
  const [data, setData] = useState<Data | null>(null);
  // Unsaved changes, keyed "KIND:id"
  const [edits, setEdits] = useState<Record<string, Status>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(false);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setError('');
    const res = await fetch(`/api/daily-attendance?date=${date}`);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to load attendance.');
      return;
    }
    setData(await res.json());
    setEdits({});
  }, [date]);

  useEffect(() => {
    setData(null);
    setSavedAt(false);
    load();
  }, [load]);

  if (!data) return <p>{error || 'Loading…'}</p>;

  const statusOf = (kind: Kind, p: Person): Status => edits[`${kind}:${p.id}`] ?? p.status;
  const setStatus = (kind: Kind, id: string, status: Status) => {
    setSavedAt(false);
    setEdits((e) => ({ ...e, [`${kind}:${id}`]: status }));
  };
  const dirty = Object.keys(edits).length > 0;

  async function save() {
    setSaving(true);
    setError('');
    const entries = Object.entries(edits).map(([k, status]) => {
      const [kind, id] = k.split(':');
      return { kind, id, status };
    });
    const res = await fetch('/api/daily-attendance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, entries }),
    });
    setSaving(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to save attendance.');
      return;
    }
    await load();
    setSavedAt(true);
  }

  const q = search.trim().toLowerCase();

  return (
    <div>
      <div className="top-actions">
        <div>
          <h2 style={{ margin: 0 }}>Daily Attendance</h2>
          <div className="meta">SOD: {data.sods.length ? data.sods.join(', ') : 'not set for this day'}</div>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} style={{ width: 'auto' }} />
          <input type="text" placeholder="Search name…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 180 }} />
          {data.canMark && (
            <button className="btn btn-primary" type="button" disabled={!dirty || saving} onClick={save}>
              {saving ? 'Saving…' : savedAt ? 'Saved ✓' : 'Save attendance'}
            </button>
          )}
        </div>
      </div>
      {error && <p style={{ color: '#b03434', fontSize: 13 }}>{error}</p>}

      {SECTIONS.map(({ key, title, kind }) => {
        const people = data[key];
        if (key === 'otherWorkers' && people.length === 0) return null;
        const shown = q ? people.filter((p) => p.name.toLowerCase().includes(q)) : people;
        const count = (s: Status) => people.filter((p) => statusOf(kind, p) === s).length;
        return (
          <div key={key} className="card" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h3 style={{ margin: 0 }}>{title}</h3>
              <div className="meta">
                {people.length} total · {count('PRESENT')} present · {count('ABSENT')} absent · {count('LEAVE')} leave
                {data.canMark && people.length > 0 && (
                  <button
                    type="button"
                    className="btn"
                    style={{ marginLeft: 12 }}
                    onClick={() => people.forEach((p) => statusOf(kind, p) !== 'PRESENT' && setStatus(kind, p.id, 'PRESENT'))}
                  >
                    All present
                  </button>
                )}
              </div>
            </div>
            {people.length === 0 ? (
              <p className="meta">No one listed.</p>
            ) : (
              <div className="table-scroll">
                <table className="plan-table">
                  <thead>
                    <tr>
                      <th style={{ width: 40 }}>Sl</th>
                      <th>Name</th>
                      <th>{kind === 'DRIVER' ? 'Vehicle' : 'Designation'}</th>
                      <th style={{ width: 260 }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((p, i) => {
                      const cur = statusOf(kind, p);
                      return (
                        <tr key={p.id}>
                          <td>{i + 1}</td>
                          <td>
                            {p.name}
                            {p.longLeave && <span className="meta"> · long leave</span>}
                          </td>
                          <td>{p.detail || ''}</td>
                          <td>
                            <div style={{ display: 'flex', gap: 6 }}>
                              {OPTIONS.map((o) => (
                                <button
                                  key={o.value}
                                  type="button"
                                  disabled={!data.canMark}
                                  onClick={() => setStatus(kind, p.id, o.value)}
                                  style={{
                                    padding: '4px 12px',
                                    borderRadius: 6,
                                    border: `1px solid ${o.color}`,
                                    background: cur === o.value ? o.color : 'transparent',
                                    color: cur === o.value ? '#fff' : o.color,
                                    cursor: data.canMark ? 'pointer' : 'default',
                                    opacity: !data.canMark && cur !== o.value ? 0.35 : 1,
                                    fontSize: 13,
                                  }}
                                >
                                  {o.label}
                                </button>
                              ))}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
