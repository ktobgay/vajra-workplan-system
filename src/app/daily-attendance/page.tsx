'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { CalendarDays, Printer, QrCode } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { useAccess } from '@/lib/useAccess';
import { attendanceQrUrl } from '@/lib/attendanceQr';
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
  documentsUrl?: string | null;
  longLeave: boolean;
  status: Status | null;
  markedBy: string | null;
  markedAt: string | null;
};
type Section = { key: string; title: string; kind: Kind; people: Person[] };
type LogRow = { id: string; kind: Kind; name: string; from: Status | null; to: Status | null; by: string; reason?: string | null; at: string };
type Data = { site: string; canMark: boolean; sods: string[]; sections: Section[]; history: LogRow[] };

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

const DEFAULT_EMERGENCY = '17445083 (HRO)';
const CARDS_PER_SHEET = 8;

export default function DailyAttendancePage() {
  const [date, setDate] = useState(toLocalISODate(new Date()));
  const [data, setData] = useState<Data | null>(null);
  // Unsaved changes, keyed "KIND:id" → status ('' = blank)
  const [edits, setEdits] = useState<Record<string, Status | ''>>({});
  // Why someone on leave is being marked present; saved in the change log.
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [search, setSearch] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [openSection, setOpenSection] = useState<string>('management');
  const [exportType, setExportType] = useState<'daily' | 'monthly'>('daily');
  const { data: session } = useSession();
  const { has } = useAccess();
  const role = (session?.user as any)?.role;
  const canQr = has('attendanceCards', role === 'ADMIN' || role === 'DIRECTOR');
  const [qrSection, setQrSection] = useState('all');
  const [qrFormat, setQrFormat] = useState<'png' | 'svg'>('png');
  const [exportMonth, setExportMonth] = useState(toLocalISODate(new Date()).slice(0, 7));
  const [qrPerson, setQrPerson] = useState<Person | null>(null);
  const [cardBloodGroup, setCardBloodGroup] = useState('');
  const [cardEmergencyContact, setCardEmergencyContact] = useState(DEFAULT_EMERGENCY);
  const [cardDocsUrl, setCardDocsUrl] = useState('');
  const [cardDocsError, setCardDocsError] = useState('');
  const [chipFilter, setChipFilter] = useState<'ALL' | Status | 'BLANK' | null>(null);
  const [chipSearch, setChipSearch] = useState('');
  const [showBulkPrint, setShowBulkPrint] = useState(false);
  const [bulkSelected, setBulkSelected] = useState<Record<string, boolean>>({});
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkSection, setBulkSection] = useState('all');
  const [bulkPrinting, setBulkPrinting] = useState(false);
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
    setCardEmergencyContact(p.emergencyContact ?? DEFAULT_EMERGENCY);
    setCardDocsUrl(p.documentsUrl ?? '');
    setCardDocsError('');
    setQrPerson(p);
  }

  async function saveCardInfoToDb(p: Person, bloodGroup: string, emergencyContact: string, documentsUrl?: string) {
    if (
      (bloodGroup.trim() || null) === (p.bloodGroup ?? null) &&
      (emergencyContact.trim() || null) === (p.emergencyContact ?? null) &&
      (documentsUrl === undefined || (documentsUrl.trim() || null) === (p.documentsUrl ?? null))
    ) {
      return;
    }
    try {
      const res = await fetch('/api/daily-attendance/card-info', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: p.kind, id: p.id, bloodGroup, emergencyContact, ...(documentsUrl !== undefined ? { documentsUrl } : {}) }),
      });
      if (documentsUrl !== undefined) {
        const d = res.ok ? null : await res.json().catch(() => ({}));
        setCardDocsError(d ? d.error || 'Could not save the documents link.' : '');
      }
      if (res.ok) {
        await load(true);
      }
    } catch {
      // silent background sync
    }
  }

  const escHtml = (s: string) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  /**
   * Opens the ID cards ready to print one-sided, eight to an A4 sheet (2 x 4,
   * 5 mm apart). Each card has the logo top-left,
   * company name top-centre and attendance QR top-right, then the person's
   * name, designation, EID and blood group, and the emergency contact strip.
   */
  async function printCards(cards: Array<{ person: Person; bloodGroup: string; emergencyContact: string }>, title: string) {
    if (cards.length === 0 || !data) return;
    const w = window.open('', '_blank', 'width=960,height=720');
    if (!w) {
      alert('Please allow pop-ups in your browser to print ID cards.');
      return;
    }
    const qrs = await Promise.all(
      cards.map((c) =>
        QRCode.toString(attendanceQrUrl(window.location.origin, data.site, c.person.kind, c.person.id), { type: 'svg', errorCorrectionLevel: 'M', margin: 1 })
      )
    );
    const card = (i: number) => {
      const { person, bloodGroup, emergencyContact } = cards[i];
      return `<div class="head">
          <img class="logo" src="${window.location.origin}/branding/logo-green.png" alt="Vajra" />
          <div class="co">VAJRA INFRATECH PTE. LTD.</div>
          <div class="qr">${qrs[i]}</div>
        </div>
        <div class="body">
          <div class="name">${escHtml(person.name)}</div>
          <div class="desig">${escHtml(person.detail || 'Staff')}</div>
          <div class="facts">
            <span><b>EID:</b> ${escHtml(person.eid || '________')}</span>
            <span><b>Blood Group:</b> ${escHtml(bloodGroup.trim() || '____')}</span>
          </div>
        </div>
        <div class="foot"><span>Emergency Contact: ${escHtml(emergencyContact.trim() || DEFAULT_EMERGENCY)}</span></div>`;
    };
    // 2 x 4 cards of 252 x 165.6 pt, 14 pt (5 mm) apart, centred on A4.
    const LEFT = [38.5, 304.5];
    const TOP = [68.3, 247.9, 427.5, 607.1];
    const sheet = (idx: number[]) =>
      `<section class="page">${idx
        .map((i, n) => `<div class="card" style="left:${LEFT[n % 2]}pt;top:${TOP[Math.floor(n / 2)]}pt">${card(i)}</div>`)
        .join('')}</section>`;
    let pages = '';
    for (let s = 0; s < cards.length; s += CARDS_PER_SHEET) {
      const idx = cards.slice(s, s + CARDS_PER_SHEET).map((_, n) => s + n);
      pages += sheet(idx);
    }

    w.document.open();
    w.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escHtml(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; background: #e5e7eb; color: #000; font-family: "Times New Roman", Times, serif; }
    .toolbar { font: 13px Arial, sans-serif; max-width: 595pt; margin: 0 auto; padding: 14px 0; display: flex; justify-content: space-between; align-items: center; gap: 12px; }
    .toolbar button { background: #1b3a24; color: #fff; border: 0; border-radius: 8px; padding: 9px 16px; font-weight: 700; cursor: pointer; white-space: nowrap; }
    .page { position: relative; width: 595pt; height: 841pt; margin: 0 auto 14px; background: #fff; overflow: hidden; }
    @font-face { font-family: 'Poppins'; font-weight: 500; font-style: normal; src: url('${window.location.origin}/branding/fonts/poppins-latin-500-normal.woff2') format('woff2'); }
    @font-face { font-family: 'Poppins'; font-weight: 600; font-style: normal; src: url('${window.location.origin}/branding/fonts/poppins-latin-600-normal.woff2') format('woff2'); }
    @font-face { font-family: 'Poppins'; font-weight: 700; font-style: normal; src: url('${window.location.origin}/branding/fonts/poppins-latin-700-normal.woff2') format('woff2'); }
    .card { position: absolute; width: 252pt; height: 165.6pt; border: 1.2pt solid #1b3a24; border-radius: 6pt; overflow: hidden; display: flex; flex-direction: column; background: #fff; font-family: 'Poppins', Arial, sans-serif; }
    .head { display: flex; align-items: center; gap: 3pt; padding: 5pt 5pt 4pt 4pt; border-bottom: 1.4pt solid #1b3a24; }
    .logo { width: 48pt; height: 48pt; object-fit: contain; flex: none; }
    .co { flex: 1; min-width: 0; text-align: center; white-space: nowrap; font-size: 10.5pt; font-weight: 700; color: #1b3a24; letter-spacing: 0; }
    .qr, .qr svg { width: 53pt; height: 53pt; display: block; flex: none; }
    .body { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 2pt 8pt; line-height: 1.3; }
    .name { font-size: 13.5pt; font-weight: 700; }
    .desig { font-size: 9.5pt; font-weight: 600; color: #333; }
    .facts { display: flex; flex-wrap: wrap; gap: 2pt 14pt; justify-content: center; font-size: 9pt; font-weight: 500; margin-top: 3pt; }
    .facts b { font-weight: 700; }
    /* The green strip is drawn as a thick border, not a background, so it
       prints even when the browser's "Background graphics" is off. */
    .foot { position: relative; height: 17pt; flex: none; }
    /* Runs 3pt past the card's bottom edge (clipped by the card) so no white
       line is left between the strip and the card border. */
    .foot::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 20pt; border-top: 20pt solid #1b3a24; }
    .foot span { position: relative; display: block; text-align: center; line-height: 17pt; color: #fff; font-size: 8.5pt; font-weight: 500; }
    @media print {
      body { background: #fff; }
      .toolbar { display: none; }
      .page { margin: 0; break-after: page; }
      .page:last-child { break-after: auto; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div><b>${escHtml(title)}</b><br />Print <b>one-sided</b> at <b>100%</b> (Actual size). ${CARDS_PER_SHEET} cards per A4 sheet.</div>
    <button onclick="window.print()">Print / Save PDF</button>
  </div>
  ${pages}
  <script>
    // Shrink the company name only as far as needed to stay on one line.
    function fitNames() {
      document.querySelectorAll('.co').forEach(function (el) {
        var size = 10.5;
        while (el.scrollWidth > el.clientWidth + 0.5 && size > 7) { size -= 0.25; el.style.fontSize = size + 'pt'; }
      });
    }
    window.addEventListener('load', function () { document.fonts.ready.then(function () { fitNames(); setTimeout(function () { window.print(); }, 150); }); });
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
    let reason = '';
    if (p.status === 'LEAVE' && (status === 'PRESENT' || status === 'LATE_PRESENT')) {
      reason = (window.prompt(`${p.name} is on leave today. Why mark them ${status === 'LATE_PRESENT' ? 'Late Present' : 'Present'}? (Saved in the change log with your name.)`) || '').trim();
      if (!reason) {
        setError('A reason is needed to change Leave to Present.');
        return;
      }
      setError('');
    }
    setReasons((r) => {
      const next = { ...r };
      if (reason) next[keyOf(p)] = reason;
      else delete next[keyOf(p)];
      return next;
    });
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
      return { kind, id, status: status || null, reason: reasons[k] || null };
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
    setReasons({});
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
                    <th>Reason</th>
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
                      <td className="meta">{h.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
      </div>
      {/* QR Code Modal */}
      {qrPerson && (() => {
        const printIdCard = async () => {
          if (
            (cardBloodGroup.trim() || null) !== (qrPerson.bloodGroup ?? null) ||
            (cardEmergencyContact.trim() || null) !== (qrPerson.emergencyContact ?? null)
          ) {
            void saveCardInfoToDb(qrPerson, cardBloodGroup, cardEmergencyContact, cardDocsUrl);
          }
          await printCards(
            [{ person: qrPerson, bloodGroup: cardBloodGroup, emergencyContact: cardEmergencyContact }],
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

              {/* Card details (auto-saved silently in background) */}
              <div style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, textAlign: 'left' }}>
                <label style={{ fontSize: 11, fontWeight: 600 }}>
                  Blood Group
                  <input
                    className="input"
                    placeholder="e.g. O+"
                    value={cardBloodGroup}
                    onChange={(e) => setCardBloodGroup(e.target.value)}
                    onBlur={() => void saveCardInfoToDb(qrPerson, cardBloodGroup, cardEmergencyContact, cardDocsUrl)}
                    style={{ marginTop: 3, width: '100%' }}
                  />
                </label>
                <label style={{ fontSize: 11, fontWeight: 600 }}>
                  Emergency Contact
                  <input
                    className="input"
                    value={cardEmergencyContact}
                    onChange={(e) => setCardEmergencyContact(e.target.value)}
                    onBlur={() => void saveCardInfoToDb(qrPerson, cardBloodGroup, cardEmergencyContact, cardDocsUrl)}
                    style={{ marginTop: 3, width: '100%' }}
                  />
                </label>
              </div>

              <label style={{ width: '100%', fontSize: 11, fontWeight: 600, textAlign: 'left' }}>
                Documents link (opens when the card's QR is scanned)
                <input
                  className="input"
                  type="url"
                  inputMode="url"
                  placeholder="https://drive.google.com/…"
                  value={cardDocsUrl}
                  onChange={(e) => setCardDocsUrl(e.target.value)}
                  onBlur={() => void saveCardInfoToDb(qrPerson, cardBloodGroup, cardEmergencyContact, cardDocsUrl)}
                  style={{ marginTop: 3, width: '100%' }}
                />
                <span className="meta" style={{ fontWeight: 400, display: 'block', marginTop: 3 }}>
                  Optional. Anyone who scans the card can open this link, so share the file as &quot;Anyone with the link can view&quot; and only put in papers the person is happy to show.
                </span>
                {cardDocsError && <span style={{ color: '#b91c1c', fontWeight: 600, display: 'block', marginTop: 3 }}>{cardDocsError}</span>}
              </label>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginTop: 4 }}>
                <button type="button" className="btn btn-primary" onClick={printIdCard}>
                  Print ID Card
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
        const sheets = Math.ceil(selectedPeople.length / CARDS_PER_SHEET);
        const toggleBulkPerson = (k: string) => setBulkSelected((prev) => ({ ...prev, [k]: !prev[k] }));

        return (
          <div
            onClick={() => setShowBulkPrint(false)}
            style={{ position: 'fixed', inset: 0, zIndex: 65, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          >
            <div className="card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 820, width: '100%', maxHeight: '88vh', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <h3 style={{ margin: 0 }}>Print Multiple Employee ID Cards (A4 Sheet)</h3>
                  <div className="meta">One-sided, {CARDS_PER_SHEET} cards per A4 sheet. Logo, company name and QR on top; name, designation, EID and blood group below.</div>
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => setShowBulkPrint(false)}>Close</button>
              </div>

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
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '4px 8px', fontSize: 12 }}
                  onClick={() => setBulkSelected((prev) => ({ ...prev, ...Object.fromEntries(filteredPeople.map((p) => [`${p.kind}:${p.id}`, true])) }))}
                >
                  Select all shown ({filteredPeople.length})
                </button>
                <button type="button" className="btn btn-secondary" style={{ padding: '4px 8px', fontSize: 12 }} onClick={() => setBulkSelected({})}>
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
                  <b>{selectedPeople.length}</b> selected{sheets > 0 && ` · ${sheets} A4 sheet${sheets > 1 ? 's' : ''}`}
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={selectedPeople.length === 0 || bulkPrinting}
                  onClick={async () => {
                    setBulkPrinting(true);
                    try {
                      await printCards(
                        selectedPeople.map((p) => ({
                          person: p,
                          bloodGroup: p.bloodGroup ?? '',
                          emergencyContact: p.emergencyContact ?? DEFAULT_EMERGENCY,
                        })),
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
                  {personHistory.leaveBalance && (
                    <div className="meta" style={{ fontSize: 12.5 }}>
                      <b>{personHistory.leaveBalance.phaseLabel}</b>
                      {personHistory.leaveBalance.joiningDate ? ` · joined ${personHistory.leaveBalance.joiningDate}` : ''} · Casual Leave left{' '}
                      <b>{personHistory.leaveBalance.casualRemaining}d</b> · Earned Leave left <b>{personHistory.leaveBalance.earnedLeaveRemaining}d</b>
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
                                  {l.reason && <div className="meta">Reason: {l.reason}</div>}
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

