'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, Printer, QrCode } from 'lucide-react';
import { useSession } from 'next-auth/react';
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
  department?: string;
  bloodGroup?: string | null;
  emergencyContact?: string | null;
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
  const { data: session } = useSession();
  const role = (session?.user as any)?.role;
  const canQr = role === 'ADMIN' || role === 'DIRECTOR';
  const [qrSection, setQrSection] = useState('all');
  const [qrFormat, setQrFormat] = useState<'png' | 'svg'>('png');
  const [exportMonth, setExportMonth] = useState(toLocalISODate(new Date()).slice(0, 7));
  const [qrPerson, setQrPerson] = useState<Person | null>(null);
  const [cardBloodGroup, setCardBloodGroup] = useState('');
  const [cardEmergencyContact, setCardEmergencyContact] = useState('17445083 (HRO)');
  const [chipFilter, setChipFilter] = useState<'ALL' | Status | 'BLANK' | null>(null);
  const [chipSearch, setChipSearch] = useState('');
  const [showBulkPrint, setShowBulkPrint] = useState(false);
  const [bulkSelected, setBulkSelected] = useState<Record<string, boolean>>({});
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkSection, setBulkSection] = useState('all');
  const [bulkMode, setBulkMode] = useState<'pair' | 'front' | 'back'>('pair');
  const [bulkPrinting, setBulkPrinting] = useState(false);
  const [bulkLimitMsg, setBulkLimitMsg] = useState('');
  const [expFrom, setExpFrom] = useState(toLocalISODate(new Date()));
  const [expTo, setExpTo] = useState(toLocalISODate(new Date()));
  const [expSection, setExpSection] = useState('all');
  const [personHistory, setPersonHistory] = useState<any | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyTab, setHistoryTab] = useState<'records' | 'logs' | 'leaves'>('records');

  async function openPersonHistory(p: Person) {
    setHistoryLoading(true);
    setHistoryTab('records');
    setPersonHistory({ person: { id: p.id, name: p.name, eid: p.eid, detail: p.detail }, records: [], logs: [], summary: null });
    const res = await fetch(`/api/daily-attendance/person-history?kind=${encodeURIComponent(p.kind)}&id=${encodeURIComponent(p.id)}`);
    if (res.ok) {
      setPersonHistory(await res.json());
    }
    setHistoryLoading(false);
  }

  function openChipModal(filter: 'ALL' | Status | 'BLANK') {
    setExpFrom(date);
    setExpTo(date);
    setExpSection('all');
    setChipSearch('');
    setChipFilter(filter);
  }

  function openQrModal(p: Person) {
    setCardBloodGroup(p.bloodGroup ?? '');
    setCardEmergencyContact(p.emergencyContact ?? '17445083 (HRO)');
    setQrPerson(p);
  }

  async function saveCardInfoToDb(p: Person, bloodGroup: string, emergencyContact: string) {
    if (
      (bloodGroup.trim() || null) === (p.bloodGroup ?? null) &&
      (emergencyContact.trim() || null) === (p.emergencyContact ?? null)
    ) {
      return;
    }
    try {
      const res = await fetch('/api/daily-attendance/card-info', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: p.kind, id: p.id, bloodGroup, emergencyContact }),
      });
      if (res.ok) {
        await load(true);
      }
    } catch {
      // silent background sync
    }
  }

  async function toDataUrl(url: string): Promise<string> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to load ${url}`);
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  const escHtml = (s: string) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  async function openA4CardSheet(
    cards: Array<{ person: Person; bloodGroup: string; emergencyContact: string }>,
    mode: 'pair' | 'front' | 'back',
    title: string
  ) {
    if (cards.length === 0) return;
    const w = window.open('', '_blank', 'width=960,height=720');
    if (!w) {
      alert('Please allow pop-ups in your browser to print ID cards.');
      return;
    }
    w.document.write('<!doctype html><html><body style="font-family:Arial,sans-serif;padding:40px;text-align:center;">Preparing A4 ID Card sheet with QR codes…</body></html>');
    const emblemDataUrl = await toDataUrl(`${window.location.origin}/branding/emblem-green.png`).catch(
      () => `${window.location.origin}/branding/emblem-green.png`
    );
    const qrDataUrls = await Promise.all(
      cards.map((c) =>
        mode === 'back'
          ? Promise.resolve('')
          : toDataUrl(
              `${window.location.origin}/api/daily-attendance/qr?kind=${encodeURIComponent(c.person.kind)}&id=${encodeURIComponent(c.person.id)}&format=png`
            ).catch(
              () =>
                `${window.location.origin}/api/daily-attendance/qr?kind=${encodeURIComponent(c.person.kind)}&id=${encodeURIComponent(c.person.id)}&format=png`
            )
      )
    );

    const frontHtml = (c: { person: Person }, qrUrl: string) => `
      <div class="id-card">
        <div class="front-head">
          <svg width="100%" height="22" viewBox="0 0 325 22" preserveAspectRatio="none" style="display:block;width:100%;height:22px;">
            <rect width="325" height="22" fill="#1b3a24" />
            <text x="162.5" y="14.5" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="9.2" font-weight="bold" letter-spacing="0.6">VAJRA INFRATECH PTE. LTD. — ATTENDANCE ID</text>
          </svg>
        </div>
        <div class="front-body">
          <img class="front-qr" src="${qrUrl}" alt="QR" />
          <div class="front-info">
            <div class="front-name">${escHtml(c.person.name)}</div>
            ${c.person.eid ? `<div class="front-eid">EID: ${escHtml(c.person.eid)}</div>` : ''}
            <div class="front-role">${escHtml(c.person.detail || 'Staff / Worker')}</div>
            <div class="front-dept">Dept: ${escHtml(c.person.department || 'Staff')}</div>
          </div>
        </div>
      </div>`;

    const backHtml = (c: { person: Person; bloodGroup: string; emergencyContact: string }) => `
      <div class="id-card back-card">
        <img class="back-watermark" src="${emblemDataUrl}" alt="Emblem" />
        <div class="back-content">
          <div class="back-name">${escHtml(c.person.name)}</div>
          <div class="back-role">${escHtml(c.person.detail || 'Staff / Worker')}</div>
          <div class="back-bg">Blood Group: ${escHtml(c.bloodGroup.trim() || '—')}</div>
          <div class="back-company">VAJRA INFRATECH PTE. LTD.</div>
          <div class="back-emg">Emergency Contact: ${escHtml(c.emergencyContact.trim() || '17445083 (HRO)')}</div>
        </div>
      </div>`;

    const gridItems = cards
      .map((c, idx) => {
        if (mode === 'front') return `<div class="card-wrap">${frontHtml(c, qrDataUrls[idx])}</div>`;
        if (mode === 'back') return `<div class="card-wrap">${backHtml(c)}</div>`;
        return `<div class="card-wrap">${frontHtml(c, qrDataUrls[idx])}</div><div class="card-wrap">${backHtml(c)}</div>`;
      })
      .join('');

    w.document.open();
    w.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escHtml(title)}</title>
  <style>
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; padding: 16px; font-family: Arial, sans-serif; background: #f3f4f6; color: #111827; }
    .toolbar { max-width: 190mm; margin: 0 auto 14px; display: flex; justify-content: space-between; align-items: center; gap: 12px; }
    .print-btn { background: #1b3a24; color: #fff; border: 0; border-radius: 8px; padding: 9px 16px; font-weight: 700; cursor: pointer; font-size: 13px; }
    .sheet {
      max-width: 190mm; margin: 0 auto;
      display: grid; grid-template-columns: repeat(2, 86mm); gap: 8mm 10mm; justify-content: center;
    }
    .card-wrap { break-inside: avoid; page-break-inside: avoid; }
    .id-card {
      width: 86mm; height: 54mm; background: #ffffff; border: 1.5px solid #111827;
      position: relative; overflow: hidden; display: flex; flex-direction: column;
    }
    .front-head {
      padding: 0; margin: 0; line-height: 0;
    }
    .front-body {
      flex: 1; display: flex; align-items: center; gap: 8px; padding: 6px 9px; position: relative;
    }
    .front-qr { width: 33mm; height: 33mm; object-fit: contain; border: 1px solid #e5e7eb; padding: 2px; background: #fff; flex-shrink: 0; }
    .front-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
    .front-name { font-size: 12.5px; font-weight: 700; color: #111827; line-height: 1.2; word-break: break-word; }
    .front-role { font-size: 10px; color: #374151; line-height: 1.2; word-break: break-word; }
    .front-eid { font-size: 11px; font-weight: 700; color: #111827; line-height: 1.2; }
    .front-dept { font-size: 10px; font-weight: 700; color: #1b3a24; line-height: 1.2; }
    .front-id {
      margin-top: 2px; display: inline-block; background: #f0fdf4; border: 1px solid #bbf7d0;
      color: #166534; font-family: monospace; font-size: 8.5px; font-weight: 700;
      padding: 2px 5px; border-radius: 4px; word-break: break-all;
    }
    .back-card {
      align-items: center; justify-content: center; text-align: center; padding: 8px 12px;
      font-family: "Times New Roman", Times, serif;
    }
    .back-watermark {
      position: absolute; inset: 0; margin: auto; width: 44mm; height: 44mm;
      object-fit: contain; opacity: 0.28; pointer-events: none; z-index: 0;
    }
    .back-content { position: relative; z-index: 1; line-height: 1.38; color: #111827; }
    .back-name { font-size: 14.5px; font-weight: 700; }
    .back-role { font-size: 12.5px; font-weight: 700; }
    .back-bg { font-size: 12px; font-weight: 700; margin-top: 1px; }
    .back-company { font-size: 12px; font-weight: 700; margin-top: 2px; }
    .back-emg { font-size: 11.5px; margin-top: 1px; }
    @media print {
      body { background: #fff; padding: 0; }
      .no-print { display: none !important; }
      .sheet { gap: 8mm 10mm; }
      @page { size: A4 portrait; margin: 12mm 8mm; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <div><strong>${escHtml(title)}</strong> · ${cards.length} employee(s) · 6 cards per A4 page (86mm × 54mm)</div>
    <button class="print-btn" onclick="window.print()">Print / Save PDF</button>
  </div>
  <div class="sheet">${gridItems}</div>
  <script>
    window.addEventListener('load', function() {
      setTimeout(function() { try { window.print(); } catch (e) {} }, 150);
    });
  </script>
</body>
</html>`);
    w.document.close();
    w.focus();
  }

  const dateRef = useRef(date);
  dateRef.current = date;
  const load = useCallback(
    async (silent = false) => {
      if (!silent) setError('');
      const res = await fetch(`/api/daily-attendance?date=${date}`);
      if (dateRef.current !== date) return; // the date was changed meanwhile
      if (!res.ok) {
        if (!silent) {
          const d = await res.json().catch(() => ({}));
          setError(d.error || 'Failed to load attendance.');
        }
        return;
      }
      const fresh = await res.json();
      if (dateRef.current !== date) return;
      setData(fresh);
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

  // Live auto-refresh every 3s while the tab is visible and nothing is unsaved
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
  const setStatus = (p: Person, status: Status | '') => {
    setSaved(false);
    setEdits((e) => {
      const next = { ...e };
      if ((status || null) === p.status) delete next[keyOf(p)];
      else next[keyOf(p)] = status;
      return next;
    });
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
          <Link href="/daily-attendance/leave" className="btn btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} title="Apply or approve leave requests (VIPL Leave Form)">
            <CalendarDays size={16} /> Leave Requests
          </Link>
          {canQr && <button
            type="button"
            className="btn btn-secondary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            onClick={() => {
              const init: Record<string, boolean> = {};
              everyone.forEach((p) => { init[`${p.kind}:${p.id}`] = false; });
              setBulkSelected(init);
              setBulkSearch('');
              setBulkSection('all');
              setShowBulkPrint(true);
            }}
            title="Select multiple employees to print ID cards on A4 sheet"
          >
            <Printer size={16} /> Print Cards (A4)
          </button>}
          <DateField value={date} onChange={(v) => v && setDate(v)} />
          <input type="text" placeholder="Search name or EID…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 180 }} />
          <button className="btn btn-primary" type="button" disabled={!dirty || saving} onClick={save}>
            {saving ? 'Saving…' : saved && !dirty ? 'Saved ✓' : dirty ? `Save attendance (${dirty})` : 'Save attendance'}
          </button>
        </div>
      </div>
      {error && <p style={{ color: '#b03434', fontSize: 13 }}>{error}</p>}

      {/* Summary + export */}
      <div className="card" style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <Chip label="People" n={everyone.length} fg="#fff" bg="var(--color-dark-forest)" onClick={() => openChipModal('ALL')} />
          {OPTIONS.map((o) => (
            <Chip key={o.value} label={o.value === 'LATE_PRESENT' ? 'Late Present' : o.label} n={totalCount(o.value)} fg={o.fg} bg={o.bg} onClick={() => openChipModal(o.value)} />
          ))}
          <Chip label="Not marked" n={totalCount(null)} fg="#67706a" bg="#f3f4f1" onClick={() => openChipModal('BLANK')} />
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
          <a className="btn btn-secondary" href={exportUrl('xlsx')} title={dirty ? 'Save first — unsaved changes are not in the export' : undefined}>
            Excel
          </a>
          <a className="btn btn-secondary" href={exportUrl('pdf')} title={dirty ? 'Save first — unsaved changes are not in the export' : undefined}>
            PDF
          </a>
          <button type="button" className="btn btn-secondary" onClick={() => openChipModal('ALL')}>
            Filtered CSV
          </button>
        </div>
      </div>

      {canQr && (
        <div className="card att-qr-bar">
          <div>
            <strong>ID-card QR codes</strong>
            <span className="meta">For scanning attendance. One image per person, in a folder per category. Use the QR icon beside a name for one person.</span>
          </div>
          <div className="att-qr-controls">
            <select value={qrSection} onChange={(e) => setQrSection(e.target.value)} aria-label="Whose QR codes">
              <option value="all">Everyone ({everyone.length})</option>
              {data.sections.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.title} ({s.people.length})
                </option>
              ))}
            </select>
            <select value={qrFormat} onChange={(e) => setQrFormat(e.target.value as 'png' | 'svg')} aria-label="Image format" style={{ width: 'auto' }}>
              <option value="png">PNG</option>
              <option value="svg">SVG (sharp at any size)</option>
            </select>
            <a className="btn btn-primary" href={`/api/daily-attendance/qr?section=${qrSection}&format=${qrFormat}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <QrCode size={16} /> Download ZIP
            </a>
          </div>
        </div>
      )}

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
                  <button type="button" className="btn" style={{ marginLeft: 12 }} onClick={() => blanks.forEach((p) => setStatus(p, 'PRESENT'))}>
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
                      {canQr && <th style={{ width: 80 }}>Card</th>}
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
                          <td>
                            <span className="att-name">
                              <button
                                type="button"
                                onClick={() => openPersonHistory(p)}
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  padding: 0,
                                  textAlign: 'left',
                                  fontWeight: 600,
                                  color: '#1b5e20',
                                  cursor: 'pointer',
                                  textDecoration: 'underline',
                                }}
                                title="Click to view full attendance history"
                              >
                                {p.name}
                              </button>
                              {canQr && (
                                <a
                                  className="att-qr-link"
                                  href={`/api/daily-attendance/qr?kind=${p.kind}&id=${p.id}&format=${qrFormat}`}
                                  title={`Download ${p.name}’s QR code (${qrFormat.toUpperCase()})`}
                                  aria-label={`Download ${p.name}’s QR code`}
                                >
                                  <QrCode size={14} />
                                </a>
                              )}
                            </span>
                          </td>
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
                          {canQr && <td>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 8px', fontSize: 12 }}
                              onClick={() => openQrModal(p)}
                              title={`Show and print ${p.name}’s ID card`}
                            >
                              <Printer size={13} /> Card
                            </button>
                          </td>}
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
      {qrPerson && (() => {
        const printFrontBackCard = async () => {
          if (
            (cardBloodGroup.trim() || null) !== (qrPerson.bloodGroup ?? null) ||
            (cardEmergencyContact.trim() || null) !== (qrPerson.emergencyContact ?? null)
          ) {
            void saveCardInfoToDb(qrPerson, cardBloodGroup, cardEmergencyContact);
          }
          await openA4CardSheet(
            [{ person: qrPerson, bloodGroup: cardBloodGroup, emergencyContact: cardEmergencyContact }],
            'pair',
            `${qrPerson.name} - Employee ID Card`
          );
        };

        return (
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
              style={{ maxWidth: 390, width: '100%', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}
            >
              {/* QR Code First */}
              <img
                src={`/api/daily-attendance/qr?kind=${encodeURIComponent(qrPerson.kind)}&id=${encodeURIComponent(qrPerson.id)}&format=svg`}
                alt={`QR for ${qrPerson.name}`}
                style={{ width: 250, height: 'auto', borderRadius: 10 }}
              />

              {/* Employee Details + Department */}
              <div style={{ width: '100%', background: 'var(--bg-muted, #f8fafc)', border: '1px solid var(--border, #e5e7eb)', borderRadius: 10, padding: '10px 12px' }}>
                <div style={{ fontWeight: 700, fontSize: 16 }}>{qrPerson.name}</div>
                {qrPerson.eid && <div style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>EID: {qrPerson.eid}</div>}
                <div className="meta" style={{ marginTop: 2 }}>{qrPerson.detail || 'Staff / Worker'}</div>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#1b3a24', marginTop: 3 }}>
                  Department: {qrPerson.department || 'Staff'}
                </div>
              </div>

              {/* Back-of-Card Details (auto-saved silently in background) */}
              <div style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, textAlign: 'left' }}>
                <label style={{ fontSize: 11, fontWeight: 600 }}>
                  Blood Group (for Back)
                  <input
                    className="input"
                    placeholder="e.g. O+"
                    value={cardBloodGroup}
                    onChange={(e) => setCardBloodGroup(e.target.value)}
                    onBlur={() => void saveCardInfoToDb(qrPerson, cardBloodGroup, cardEmergencyContact)}
                    style={{ marginTop: 3, width: '100%' }}
                  />
                </label>
                <label style={{ fontSize: 11, fontWeight: 600 }}>
                  Emergency Contact
                  <input
                    className="input"
                    value={cardEmergencyContact}
                    onChange={(e) => setCardEmergencyContact(e.target.value)}
                    onBlur={() => void saveCardInfoToDb(qrPerson, cardBloodGroup, cardEmergencyContact)}
                    style={{ marginTop: 3, width: '100%' }}
                  />
                </label>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginTop: 4 }}>
                <button type="button" className="btn btn-primary" onClick={printFrontBackCard}>
                  Print Front &amp; Back Card
                </button>
                <a
                  href={`/api/daily-attendance/qr?kind=${encodeURIComponent(qrPerson.kind)}&id=${encodeURIComponent(qrPerson.id)}&format=svg`}
                  download={`${qrPerson.name}-ID-Card.svg`}
                  className="btn btn-secondary"
                >
                  Download QR
                </a>
                <button type="button" className="btn btn-secondary" onClick={() => setQrPerson(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {/* Bulk A4 Card Print Modal */}
      {showBulkPrint && (() => {
        const bq = bulkSearch.trim().toLowerCase();
        const filteredPeople = data.sections.flatMap((sec) =>
          sec.people
            .filter((p) => {
              if (bulkSection !== 'all' && sec.key !== bulkSection) return false;
              if (bq) {
                const hay = `${p.name} ${p.eid ?? ''} ${p.detail} ${sec.title} ${p.department || ''}`.toLowerCase();
                if (!hay.includes(bq)) return false;
              }
              return true;
            })
            .map((p) => ({ ...p, sectionTitle: sec.title }))
        );
        const selectedPeople = everyone.filter((p) => bulkSelected[`${p.kind}:${p.id}`]);
        const maxForA4 = bulkMode === 'pair' ? 3 : 6;
        const limitLabel =
          bulkMode === 'pair'
            ? `One A4 sheet fits up to ${maxForA4} people (3 fronts + 3 backs = 6 cards).`
            : `One A4 sheet fits up to ${maxForA4} people (6 cards).`;

        const toggleBulkPerson = (k: string) => {
          setBulkLimitMsg('');
          if (bulkSelected[k]) {
            setBulkSelected((prev) => ({ ...prev, [k]: false }));
            return;
          }
          if (selectedPeople.length >= maxForA4) {
            setBulkLimitMsg(`That’s the limit. ${limitLabel}`);
            return;
          }
          setBulkSelected((prev) => ({ ...prev, [k]: true }));
        };

        return (
          <div
            onClick={() => setShowBulkPrint(false)}
            style={{ position: 'fixed', inset: 0, zIndex: 65, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          >
            <div className="card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 820, width: '100%', maxHeight: '88vh', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <h3 style={{ margin: 0 }}>Print Multiple Employee ID Cards (A4 Sheet)</h3>
                  <div className="meta">1 A4 Sheet Limit: Max <b>{maxForA4}</b> employee(s) ({bulkMode === 'pair' ? 'Front + Back = 6 cards' : '6 cards'}) · Size 86mm × 54mm</div>
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => setShowBulkPrint(false)}>Close</button>
              </div>

              {bulkLimitMsg && (
                <div style={{ padding: '8px 12px', borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: 12.5, fontWeight: 600 }}>
                  {bulkLimitMsg}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: 10, background: '#f5f6f4', borderRadius: 8, fontSize: 12 }}>
                <input
                  type="text"
                  placeholder="Search name, EID, dept…"
                  value={bulkSearch}
                  onChange={(e) => setBulkSearch(e.target.value)}
                  style={{ width: 170, padding: '5px 8px' }}
                />
                <select value={bulkSection} onChange={(e) => setBulkSection(e.target.value)} style={{ width: 'auto', padding: '5px 8px' }}>
                  <option value="all">All Sections</option>
                  {data.sections.map((s) => (
                    <option key={s.key} value={s.key}>{s.title}</option>
                  ))}
                </select>
                <select
                  value={bulkMode}
                  onChange={(e) => {
                    const nextMode = e.target.value as 'pair' | 'front' | 'back';
                    const nextMax = nextMode === 'pair' ? 3 : 6;
                    setBulkMode(nextMode);
                    setBulkLimitMsg('');
                    if (selectedPeople.length > nextMax) {
                      const trimmed: Record<string, boolean> = {};
                      selectedPeople.slice(0, nextMax).forEach((p) => { trimmed[`${p.kind}:${p.id}`] = true; });
                      setBulkSelected(trimmed);
                      setBulkLimitMsg(`One A4 sheet fits up to ${nextMax} people here, so only the first ${nextMax} are still selected.`);
                    }
                  }}
                  style={{ width: 'auto', padding: '5px 8px' }}
                >
                  <option value="pair">Front &amp; Back Side-by-Side (Max 3 / A4)</option>
                  <option value="front">Fronts Only (Max 6 / A4)</option>
                  <option value="back">Backs Only (Max 6 / A4)</option>
                </select>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '4px 8px', fontSize: 12 }}
                  onClick={() => {
                    setBulkLimitMsg('');
                    const next = { ...bulkSelected };
                    let count = Object.values(next).filter(Boolean).length;
                    let hitLimit = false;
                    for (const p of filteredPeople) {
                      const k = `${p.kind}:${p.id}`;
                      if (next[k]) continue;
                      if (count >= maxForA4) {
                        hitLimit = true;
                        break;
                      }
                      next[k] = true;
                      count++;
                    }
                    setBulkSelected(next);
                    if (hitLimit) {
                      setBulkLimitMsg(`That’s the limit. ${limitLabel}`);
                    }
                  }}
                >
                  Fill A4 ({Math.min(filteredPeople.length, maxForA4)})
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '4px 8px', fontSize: 12 }}
                  onClick={() => { setBulkSelected({}); setBulkLimitMsg(''); }}
                >
                  Clear
                </button>
              </div>

              <div className="table-scroll" style={{ overflowY: 'auto', flex: 1 }}>
                <table className="plan-table">
                  <thead>
                    <tr>
                      <th style={{ width: 36 }}>Pick</th>
                      <th>EID</th>
                      <th>Name</th>
                      <th>Department</th>
                      <th>Designation</th>
                      <th>Blood Group</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPeople.length === 0 ? (
                      <tr><td colSpan={6} className="meta" style={{ textAlign: 'center', padding: 18 }}>No employees match.</td></tr>
                    ) : (
                      filteredPeople.map((p) => {
                        const k = `${p.kind}:${p.id}`;
                        const checked = !!bulkSelected[k];
                        return (
                          <tr key={k} onClick={() => toggleBulkPerson(k)} style={{ cursor: 'pointer', background: checked ? '#f0fdf4' : undefined }}>
                            <td>
                              <input type="checkbox" checked={checked} onChange={() => {}} />
                            </td>
                            <td className="meta">{p.eid || '—'}</td>
                            <td><b>{p.name}</b></td>
                            <td>{p.department || p.sectionTitle}</td>
                            <td className="meta">{p.detail || '—'}</td>
                            <td className="meta">{p.bloodGroup || '—'}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <span className="meta">
                  <b>{selectedPeople.length} / {maxForA4}</b> employee(s) selected for 1 A4 sheet
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={selectedPeople.length === 0 || bulkPrinting}
                  onClick={async () => {
                    setBulkPrinting(true);
                    try {
                      await openA4CardSheet(
                        selectedPeople.map((p) => ({
                          person: p,
                          bloodGroup: p.bloodGroup ?? '',
                          emergencyContact: p.emergencyContact ?? '17445083 (HRO)',
                        })),
                        bulkMode,
                        `Employee ID Cards (${selectedPeople.length})`
                      );
                    } finally {
                      setBulkPrinting(false);
                    }
                  }}
                >
                  {bulkPrinting ? 'Preparing QR Sheet…' : `Print ${selectedPeople.length} Selected Card(s)`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Summary Chip Filtered List & Export Modal */}
      {chipFilter && (() => {
        const cq = chipSearch.trim().toLowerCase();
        const rows = data.sections.flatMap((sec) =>
          sec.people
            .filter((p) => {
              if (expSection !== 'all' && sec.key !== expSection) return false;
              const st = statusOf(p);
              if (chipFilter === 'BLANK' && st !== null) return false;
              if (chipFilter !== 'ALL' && chipFilter !== 'BLANK' && st !== chipFilter) return false;
              if (cq) {
                const hay = `${p.name} ${p.eid ?? ''} ${p.detail} ${sec.title} ${p.department || ''}`.toLowerCase();
                if (!hay.includes(cq)) return false;
              }
              return true;
            })
            .map((p) => ({ ...p, sectionTitle: sec.title, currentStatus: statusOf(p) }))
        );
        const titleMap: Record<string, string> = {
          ALL: 'All Employees',
          PRESENT: 'Present Employees',
          LATE_PRESENT: 'Late Present (LP) Employees',
          LEAVE: 'On Leave Employees',
          ON_TOUR: 'On Tour Employees',
          ABSENT: 'Absent Employees',
          BLANK: 'Not Marked Employees',
        };
        const filteredCsvHref = `/api/daily-attendance/export-filtered?from=${encodeURIComponent(expFrom)}&to=${encodeURIComponent(expTo)}&status=${encodeURIComponent(chipFilter)}&section=${encodeURIComponent(expSection)}`;
        return (
          <div
            onClick={() => setChipFilter(null)}
            style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          >
            <div className="card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 820, width: '100%', maxHeight: '85vh', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <h3 style={{ margin: 0 }}>{titleMap[chipFilter] || chipFilter} ({rows.length})</h3>
                  <div className="meta">Date: {date} · Click any employee name to view their full history</div>
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => setChipFilter(null)}>Close</button>
              </div>

              {/* Export & Search Filters Bar */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: 10, background: '#f5f6f4', borderRadius: 8, fontSize: 12 }}>
                <input
                  type="text"
                  placeholder="Search name, EID, dept…"
                  value={chipSearch}
                  onChange={(e) => setChipSearch(e.target.value)}
                  style={{ width: 170, padding: '5px 8px' }}
                />
                <span className="meta"><b>Export Filters:</b></span>
                <label>From <input type="date" value={expFrom} onChange={(e) => setExpFrom(e.target.value)} style={{ width: 'auto', padding: '4px 6px' }} /></label>
                <label>To <input type="date" value={expTo} onChange={(e) => setExpTo(e.target.value)} style={{ width: 'auto', padding: '4px 6px' }} /></label>
                <select value={expSection} onChange={(e) => setExpSection(e.target.value)} style={{ width: 'auto', padding: '4px 8px' }}>
                  <option value="all">All Sections</option>
                  {data.sections.map((s) => (
                    <option key={s.key} value={s.key}>{s.title}</option>
                  ))}
                </select>
                <select value={chipFilter} onChange={(e) => setChipFilter(e.target.value as any)} style={{ width: 'auto', padding: '4px 8px' }}>
                  <option value="ALL">All Statuses</option>
                  <option value="PRESENT">Present</option>
                  <option value="LATE_PRESENT">Late Present (LP)</option>
                  <option value="LEAVE">Leave</option>
                  <option value="ON_TOUR">On Tour</option>
                  <option value="ABSENT">Absent</option>
                  <option value="BLANK">Not Marked</option>
                </select>
                <a href={filteredCsvHref} className="btn btn-primary" style={{ marginLeft: 'auto' }}>
                  Export Filtered CSV
                </a>
              </div>

              <div className="table-scroll" style={{ overflowY: 'auto', flex: 1 }}>
                <table className="plan-table">
                  <thead>
                    <tr>
                      <th>Sl</th>
                      <th>Name</th>
                      <th>Department / Section</th>
                      <th>Designation</th>
                      <th>Status</th>
                      <th>Marked By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 ? (
                      <tr><td colSpan={6} className="meta" style={{ textAlign: 'center', padding: 20 }}>No employees match this filter.</td></tr>
                    ) : (
                      rows.map((r, idx) => {
                        const lk = look(r.currentStatus);
                        return (
                          <tr key={`${r.kind}:${r.id}`}>
                            <td>{idx + 1}</td>
                            <td>
                              <button
                                type="button"
                                onClick={() => openPersonHistory(r)}
                                style={{ background: 'none', border: 'none', padding: 0, fontWeight: 600, color: '#1b5e20', cursor: 'pointer', textDecoration: 'underline' }}
                              >
                                {r.name}
                              </button>
                            </td>
                            <td>{r.sectionTitle}</td>
                            <td>{r.detail}</td>
                            <td>
                              <span style={{ padding: '2px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, color: lk?.fg ?? '#67706a', background: lk?.bg ?? '#f3f4f1' }}>
                                {lk?.label ?? 'Not marked'}
                              </span>
                            </td>
                            <td className="meta">{r.markedBy ? `${r.markedBy} · ${fmtTime(r.markedAt!)}` : '—'}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Full Employee History Modal */}
      {personHistory && (() => {
        const latestRec = personHistory.records?.[0] ?? null;
        const latestLook = latestRec ? look(latestRec.status) : null;
        const badgeFor = (s: Status | null) => {
          const lk = look(s);
          if (!lk) return <span style={{ padding: '2px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, background: '#f3f4f6', color: '#4b5563' }}>Not Marked</span>;
          return <span style={{ padding: '2px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, color: lk.fg, background: lk.bg }}>{lk.label}</span>;
        };
        return (
          <div
            onClick={() => setPersonHistory(null)}
            style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(0,0,0,0.65)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          >
            <div className="card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 820, width: '100%', maxHeight: '88vh', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <h3 style={{ margin: 0 }}>{personHistory.person?.name} — Attendance History</h3>
                  <div className="meta" style={{ marginTop: 2 }}>
                    {personHistory.person?.detail ? `${personHistory.person.detail} · ` : ''}
                    {personHistory.person?.eid ? `EID: ${personHistory.person.eid}` : null}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {latestRec && (
                    <span style={{ fontSize: 12, color: latestLook?.fg ?? '#333', background: latestLook?.bg ?? '#eee', padding: '4px 10px', borderRadius: 999, fontWeight: 700 }}>
                      Latest ({latestRec.date}): {latestRec.statusLabel}
                    </span>
                  )}
                  <button type="button" className="btn btn-secondary" onClick={() => setPersonHistory(null)}>Close</button>
                </div>
              </div>

              {historyLoading ? (
                <p className="meta">Loading complete history…</p>
              ) : (
                <>
                  {personHistory.summary && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <Chip label="Present" n={personHistory.summary.PRESENT} fg="#1b5e20" bg="#d7edd8" />
                      <Chip label="Late Present" n={personHistory.summary.LATE_PRESENT} fg="#0d47a1" bg="#d8e7fa" />
                      <Chip label="Leave" n={personHistory.summary.LEAVE} fg="#8a4b00" bg="#fce6c4" />
                      <Chip label="On Tour" n={personHistory.summary.ON_TOUR} fg="#5b1a87" bg="#eadcf5" />
                      <Chip label="Absent" n={personHistory.summary.ABSENT} fg="#8e1b1b" bg="#f8d7d7" />
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" className={historyTab === 'records' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setHistoryTab('records')}>
                      Day-by-Day Summary ({personHistory.records?.length || 0})
                    </button>
                    <button type="button" className={historyTab === 'logs' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setHistoryTab('logs')}>
                      Activity Timeline ({personHistory.logs?.length || 0})
                    </button>
                    <button type="button" className={historyTab === 'leaves' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setHistoryTab('leaves')}>
                      Leave Applications ({personHistory.leaves?.length || 0})
                    </button>
                  </div>

                  <div className="table-scroll" style={{ overflowY: 'auto', flex: 1 }}>
                    {historyTab === 'records' ? (
                      <table className="plan-table">
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Final Status</th>
                            <th>Marked By</th>
                            <th>Last Updated</th>
                          </tr>
                        </thead>
                        <tbody>
                          {personHistory.records.length === 0 ? (
                            <tr><td colSpan={4} className="meta" style={{ textAlign: 'center', padding: 18 }}>No attendance records yet.</td></tr>
                          ) : (
                            personHistory.records.map((r: any) => (
                              <tr key={r.id}>
                                <td><b>{r.date}</b></td>
                                <td>{badgeFor(r.status)}</td>
                                <td>{r.markedBy}</td>
                                <td className="meta">{fmtTime(r.updatedAt)}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    ) : historyTab === 'logs' ? (
                      <table className="plan-table">
                        <thead>
                          <tr>
                            <th>Date &amp; Time</th>
                            <th>What Happened</th>
                            <th>Done By</th>
                          </tr>
                        </thead>
                        <tbody>
                          {personHistory.logs.length === 0 ? (
                            <tr><td colSpan={3} className="meta" style={{ textAlign: 'center', padding: 18 }}>No activity recorded yet.</td></tr>
                          ) : (
                            personHistory.logs.map((l: any) => (
                              <tr key={l.id}>
                                <td className="meta">
                                  <b style={{ color: 'inherit' }}>{l.date}</b>
                                  <div>{fmtTime(l.changedAt)}</div>
                                </td>
                                <td>
                                  {!l.fromStatus && l.toStatus ? (
                                    <span>Marked as {badgeFor(l.toStatus)}</span>
                                  ) : l.fromStatus && !l.toStatus ? (
                                    <span>Cleared status <span className="meta">(was {statusLabel(l.fromStatus)})</span></span>
                                  ) : (
                                    <span>Changed from <b>{statusLabel(l.fromStatus)}</b> to {badgeFor(l.toStatus)}</span>
                                  )}
                                </td>
                                <td>{l.changedBy}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    ) : null}
                    {historyTab === 'leaves' && (
                      <table className="plan-table">
                        <thead>
                          <tr>
                            <th>Leave Type</th>
                            <th>Requested</th>
                            <th>Approved</th>
                            <th>Supervisor</th>
                            <th>Final (GM/HRAD)</th>
                            <th>Reason</th>
                          </tr>
                        </thead>
                        <tbody>
                          {!personHistory.leaves || personHistory.leaves.length === 0 ? (
                            <tr><td colSpan={6} className="meta" style={{ textAlign: 'center', padding: 18 }}>No leave applications submitted yet.</td></tr>
                          ) : (
                            personHistory.leaves.map((lv: any) => (
                              <tr key={lv.id}>
                                <td><b>{lv.leaveType.replace(/_/g, ' ')}</b></td>
                                <td>
                                  <div><b>{lv.totalDays}d</b></div>
                                  <div className="meta">{lv.fromDate} → {lv.toDate}</div>
                                </td>
                                <td>
                                  {lv.approvedDays ? (
                                    <>
                                      <b style={{ color: lv.approvedDays < lv.totalDays ? '#b45309' : '#15803d' }}>{lv.approvedDays}d</b>
                                      <div className="meta">{lv.approvedFromDate} → {lv.approvedToDate}</div>
                                    </>
                                  ) : (
                                    <span className="meta">—</span>
                                  )}
                                </td>
                                <td className="meta">{lv.supervisorStatus} ({lv.supervisorName})</td>
                                <td>
                                  <b style={{ color: lv.finalStatus === 'APPROVED' ? '#15803d' : lv.finalStatus === 'NOT_APPROVED' ? '#b91c1c' : '#b45309' }}>
                                    {lv.finalStatus}
                                  </b>
                                </td>
                                <td className="meta">{lv.reason}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function Chip({ label, n, fg, bg, onClick }: { label: string; n: number; fg: string; bg: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        background: bg,
        color: fg,
        borderRadius: 8,
        padding: '6px 12px',
        minWidth: 80,
        border: 'none',
        textAlign: 'left',
        cursor: onClick ? 'pointer' : 'default',
      }}
      title={onClick ? `Click to view & export ${label}` : undefined}
    >
      <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.1 }}>{n}</div>
      <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.04em' }}>{label}</div>
    </button>
  );
}

