'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { MapPin, QrCode } from 'lucide-react';
import { toLocalISODate } from '@/lib/format';
import { DateField, MonthField } from '@/components/DateField';

type Status = 'PRESENT' | 'LEAVE' | 'LATE_PRESENT' | 'ON_TOUR' | 'ABSENT';
type Kind = 'WORKER' | 'DRIVER' | 'USER';
type Person = {
  kind: Kind;
  id: string;
  name: string;
  eid: string | null;
  detail: string;
  longLeave: boolean;
  status: Status | null;
  markedBy: string | null;
  markedAt: string | null;
};
type Section = { key: string; title: string; kind: Kind; people: Person[] };
type LogRow = { id: string; kind: Kind; name: string; from: Status | null; to: Status | null; by: string; at: string };
type Data = { canMark: boolean; sods: string[]; sections: Section[]; history: LogRow[] };

const OPTIONS: { value: Status; label: string; fg: string; bg: string }[] = [
  { value: 'PRESENT', label: 'Present', fg: '#1b5e20', bg: '#d7edd8' },
  { value: 'LEAVE', label: 'Leave', fg: '#8a4b00', bg: '#fce6c4' },
  { value: 'LATE_PRESENT', label: 'LP', fg: '#0d47a1', bg: '#d8e7fa' },
  { value: 'ON_TOUR', label: 'Tour', fg: '#5b1a87', bg: '#eadcf5' },
  { value: 'ABSENT', label: 'Absent', fg: '#8e1b1b', bg: '#f8d7d7' },
];
const CODE: Record<Status, string> = { PRESENT: 'P', LEAVE: 'L', LATE_PRESENT: 'LP', ON_TOUR: 'T', ABSENT: 'A' };
const look = (s: Status | null) => (s ? OPTIONS.find((o) => o.value === s) ?? null : null);
const statusLabel = (s: Status | null) => look(s)?.label ?? 'blank';
const fmtTime = (s: string) => new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });

export default function DailyAttendancePage() {
  const [date, setDate] = useState(toLocalISODate(new Date()));
  const [data, setData] = useState<Data | null>(null);
  // Unsaved changes, keyed "KIND:id" → status ('' = blank)
  const [edits, setEdits] = useState<Record<string, Status | ''>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [search, setSearch] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [openSection, setOpenSection] = useState<string>('management');
  const [exportType, setExportType] = useState<'daily' | 'monthly'>('daily');
  const [exportMonth, setExportMonth] = useState(toLocalISODate(new Date()).slice(0, 7));
  const [qrPerson, setQrPerson] = useState<Person | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setError('');
      const res = await fetch(`/api/daily-attendance?date=${date}`);
      if (!res.ok) {
        if (!silent) {
          const d = await res.json().catch(() => ({}));
          setError(d.error || 'Failed to load attendance.');
        }
        return;
      }
      setData(await res.json());
      if (!silent) setEdits({});
    },
    [date]
  );

  useEffect(() => {
    setData(null);
    setSaved(false);
    setExportMonth(date.slice(0, 7));
    load();
  }, [load, date]);

  // Live auto-refresh every 3s when tab is visible and no unsaved manual edits
  const hasUnsaved = Object.keys(edits).length > 0;
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && !hasUnsaved && !saving) {
        load(true);
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [load, hasUnsaved, saving]);

  if (!data) return <p>{error || 'Loading…'}</p>;

  const keyOf = (p: Person) => `${p.kind}:${p.id}`;
  const statusOf = (p: Person): Status | null => {
    const e = edits[keyOf(p)];
    return e === undefined ? p.status : e || null;
  };
  const setStatus = async (p: Person, status: Status | '', bulk = false) => {
    setSaved(false);
    if (bulk) {
      setEdits((e) => {
        const next = { ...e };
        if ((status || null) === p.status) delete next[keyOf(p)];
        else next[keyOf(p)] = status;
        return next;
      });
      return;
    }
    // Single row dropdown change: save immediately so user doesn't have to click Save!
    setSaving(true);
    setError('');
    const res = await fetch('/api/daily-attendance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, entries: [{ kind: p.kind, id: p.id, status: status || null }] }),
    });
    setSaving(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to save attendance.');
      return;
    }
    await load(true);
    setSaved(true);
  };
  const dirty = Object.keys(edits).length;

  async function save() {
    setSaving(true);
    setError('');
    const entries = Object.entries(edits).map(([k, status]) => {
      const [kind, id] = k.split(':');
      return { kind, id, status: status || null };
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
    setSaved(true);
  }

  const exportUrl = (format: 'xlsx' | 'pdf') =>
    exportType === 'daily'
      ? `/api/daily-attendance/export?type=daily&date=${date}&format=${format}`
      : `/api/daily-attendance/export?type=monthly&month=${exportMonth}&format=${format}`;

  const q = search.trim().toLowerCase();
  const everyone = data.sections.flatMap((s) => s.people);
  const totalCount = (s: Status | null) => everyone.filter((p) => statusOf(p) === s).length;

  return (
    <div>
      <div className="top-actions">
        <div>
          <h2 style={{ margin: 0 }}>Daily Attendance</h2>
          <div className="meta">
            SOD: {data.sods.length ? data.sods.join(', ') : 'not set for this day'} · anyone can mark; every change is recorded
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <Link href="/daily-attendance/scan" className="btn btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} title="Mark today’s attendance by scanning ID-card QR codes">
            <QrCode size={16} /> Scan QR
          </Link>
          <Link href="/daily-attendance/zones" className="btn btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} title="Configure GPS geofence site zones">
            <MapPin size={16} /> Site Zones
          </Link>
          <DateField value={date} onChange={(v) => v && setDate(v)} />
          <input type="text" placeholder="Search name or EID…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 180 }} />
          <button className="btn btn-primary" type="button" disabled={!dirty || saving} onClick={save}>
            {saving ? 'Saving…' : saved && !dirty ? 'Saved ✓' : dirty ? `Save attendance (${dirty})` : 'Save attendance'}
          </button>
        </div>
      </div>
      {error && <p style={{ color: '#b03434', fontSize: 13 }}>{error}</p>}

      {/* Summary + export */}
      <div className="card" style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Chip label="People" n={everyone.length} fg="#fff" bg="var(--color-dark-forest)" />
          {OPTIONS.map((o) => (
            <Chip key={o.value} label={o.value === 'LATE_PRESENT' ? 'Late Present' : o.label} n={totalCount(o.value)} fg={o.fg} bg={o.bg} />
          ))}
          <Chip label="Not marked" n={totalCount(null)} fg="#67706a" bg="#f3f4f1" />
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="meta">Export</span>
          <select value={exportType} onChange={(e) => setExportType(e.target.value as 'daily' | 'monthly')} style={{ width: 'auto' }}>
            <option value="daily">Daily ({date})</option>
            <option value="monthly">Monthly</option>
          </select>
          {exportType === 'monthly' && (
            <MonthField value={exportMonth} onChange={(v) => v && setExportMonth(v)} />
          )}
          <a className="btn" href={exportUrl('xlsx')} title={dirty ? 'Save first — unsaved changes are not in the export' : undefined}>
            Excel
          </a>
          <a className="btn" href={exportUrl('pdf')} title={dirty ? 'Save first — unsaved changes are not in the export' : undefined}>
            PDF
          </a>
        </div>
      </div>

      {/* Category cards — pick one to mark it; a search shows matches from every category */}
      <div className="att-cards">
        {data.sections.map((sec) => {
          const n = sec.people.length;
          const marked = sec.people.filter((p) => statusOf(p)).length;
          const c = (st: Status) => sec.people.filter((p) => statusOf(p) === st).length;
          const pending = sec.people.filter((p) => edits[keyOf(p)] !== undefined).length;
          const active = !q && openSection === sec.key;
          return (
            <button key={sec.key} type="button" className={`att-card${active ? ' active' : ''}`} onClick={() => { setSearch(''); setOpenSection(sec.key); }}>
              <div className="att-card-top">
                <span className="att-card-title">{sec.title}</span>
                <span className="att-card-count">{n}</span>
              </div>
              <div className="att-card-bar">
                <span style={{ width: `${n ? (marked / n) * 100 : 0}%` }} />
              </div>
              <div className="att-card-stats">
                {OPTIONS.map((o) => (
                  <span key={o.value} style={{ color: o.fg, background: o.bg }} title={o.value === 'LATE_PRESENT' ? 'Late Present' : o.label}>
                    {CODE[o.value]} {c(o.value)}
                  </span>
                ))}
              </div>
              <div className="att-card-foot">
                {marked === n && n > 0 ? 'All marked' : `${n - marked} not marked`}
                {pending > 0 && <strong> · {pending} unsaved</strong>}
              </div>
            </button>
          );
        })}
      </div>

      {data.sections.map((sec) => {
        const people = sec.people;
        if (!q && sec.key !== openSection) return null;
        const shown = q ? people.filter((p) => p.name.toLowerCase().includes(q) || (p.eid || '').toLowerCase().includes(q)) : people;
        if (q && shown.length === 0) return null;
        const count = (s: Status | null) => people.filter((p) => statusOf(p) === s).length;
        const blanks = people.filter((p) => !statusOf(p));
        return (
          <div key={sec.key} className="card" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h3 style={{ margin: 0 }}>
                {sec.title} <span className="meta">({people.length})</span>
              </h3>
              <div className="meta" style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                {count('PRESENT')} present · {count('LATE_PRESENT')} LP · {count('LEAVE')} leave · {count('ON_TOUR')} tour · {count('ABSENT')} absent · {count(null)} blank
                {blanks.length > 0 && (
                  <button type="button" className="btn" style={{ marginLeft: 12 }} onClick={() => blanks.forEach((p) => setStatus(p, 'PRESENT', true))}>
                    Mark blanks Present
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
                      <th style={{ width: 120 }}>EID</th>
                      <th style={{ minWidth: 140 }}>Name</th>
                      <th style={{ minWidth: 120 }}>{sec.kind === 'DRIVER' ? 'Vehicle' : 'Designation'}</th>
                      <th style={{ minWidth: 155 }}>Status</th>
                      <th style={{ minWidth: 170 }}>Marked by</th>
                      <th style={{ width: 80 }}>QR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((p, i) => {
                      const cur = statusOf(p);
                      const lk = look(cur);
                      const changed = edits[keyOf(p)] !== undefined;
                      return (
                        <tr key={p.id} style={changed ? { background: '#fffbea' } : undefined}>
                          <td>{i + 1}</td>
                          <td className="meta" style={{ whiteSpace: 'nowrap' }}>{p.eid || '—'}</td>
                          <td>{p.name}</td>
                          <td>{p.detail}</td>
                          <td>
                            <select
                              value={cur ?? ''}
                              onChange={(e) => setStatus(p, e.target.value as Status | '')}
                              style={{
                                width: '100%',
                                minWidth: 135,
                                padding: '6px 10px',
                                borderRadius: 8,
                                borderWidth: 1.5,
                                borderStyle: 'solid',
                                fontSize: 13,
                                lineHeight: 1.3,
                                fontWeight: cur ? 700 : 400,
                                color: lk?.fg ?? '#67706a',
                                backgroundColor: lk?.bg ?? '#ffffff',
                                borderColor: lk?.fg ?? '#d5d9d4',
                              }}
                            >
                              <option value="">—</option>
                              {OPTIONS.map((o) => (
                                <option key={o.value} value={o.value}>
                                  {o.value === 'LATE_PRESENT' ? 'LP (Late Present)' : o.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="meta">
                            {changed ? 'unsaved' : p.markedBy ? `${p.markedBy} · ${fmtTime(p.markedAt!)}` : ''}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 8px', fontSize: 12 }}
                              onClick={() => setQrPerson(p)}
                              title={`Show QR for ${p.name}`}
                            >
                              <QrCode size={13} /> QR
                            </button>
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

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0 }}>
            Change history <span className="meta">({data.history.length})</span>
          </h3>
          <button type="button" className="btn" onClick={() => setShowHistory((s) => !s)}>
            {showHistory ? 'Hide' : 'Show'}
          </button>
        </div>
        {showHistory &&
          (data.history.length === 0 ? (
            <p className="meta">No changes recorded for this day.</p>
          ) : (
            <div className="table-scroll" style={{ marginTop: 10 }}>
              <table className="plan-table">
                <thead>
                  <tr>
                    <th style={{ width: 160 }}>When</th>
                    <th>Changed by</th>
                    <th>Person</th>
                    <th>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {data.history.map((h) => (
                    <tr key={h.id}>
                      <td className="meta">{fmtTime(h.at)}</td>
                      <td>{h.by}</td>
                      <td>{h.name}</td>
                      <td>
                        {statusLabel(h.from)} → <strong style={{ color: look(h.to)?.fg }}>{statusLabel(h.to)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
      </div>
      {/* QR Code Modal */}
      {qrPerson && (
        <div
          onClick={() => setQrPerson(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            className="card"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: 340, width: '100%', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}
          >
            <img
              src={`/api/daily-attendance/qr?kind=${encodeURIComponent(qrPerson.kind)}&id=${encodeURIComponent(qrPerson.id)}&format=svg`}
              alt={`QR for ${qrPerson.name}`}
              style={{ width: 260, height: 'auto', borderRadius: 10 }}
            />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
              <a
                href={`/api/daily-attendance/qr?kind=${encodeURIComponent(qrPerson.kind)}&id=${encodeURIComponent(qrPerson.id)}&format=svg`}
                download={`${qrPerson.name}-ID-Card.svg`}
                className="btn btn-primary"
              >
                Download Card
              </a>
              <button type="button" className="btn btn-secondary" onClick={() => setQrPerson(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Chip({ label, n, fg, bg }: { label: string; n: number; fg: string; bg: string }) {
  return (
    <div style={{ background: bg, color: fg, borderRadius: 8, padding: '6px 12px', minWidth: 80 }}>
      <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.1 }}>{n}</div>
      <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.04em' }}>{label}</div>
    </div>
  );
}
