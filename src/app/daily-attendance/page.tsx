'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { CalendarDays, Printer, QrCode } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { useAccess } from '@/lib/useAccess';
import { attendanceQrUrl } from '@/lib/attendanceQr';
import { toLocalISODate } from '@/lib/format';
import { workerLeaveUsed } from '@/lib/leavePolicy';
import { DateField, MonthField } from '@/components/DateField';

type Status = 'PRESENT' | 'LEAVE' | 'LATE_PRESENT' | 'HALF_DAY' | 'ON_TOUR' | 'ABSENT';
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
  { value: 'HALF_DAY', label: 'Half Day', fg: '#00695c', bg: '#d2efea' },
  { value: 'ON_TOUR', label: 'Tour', fg: '#5b1a87', bg: '#eadcf5' },
  { value: 'ABSENT', label: 'Absent', fg: '#8e1b1b', bg: '#f8d7d7' },
];
const CODE: Record<Status, string> = { PRESENT: 'P', LEAVE: 'L', LATE_PRESENT: 'LP', HALF_DAY: 'HD', ON_TOUR: 'T', ABSENT: 'A' };
const look = (s: Status | null) => (s ? OPTIONS.find((o) => o.value === s) ?? null : null);
const statusLabel = (s: Status | null) => look(s)?.label ?? 'blank';
const fmtTime = (s: string) => new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });

const DEFAULT_EMERGENCY = '17445083 (HRO)';
const CARDS_PER_SHEET = 8;
// Management, technicians and drivers/operators get the name-card layout
// ("Back B": logo and company name top-left, details on the left, QR on the
// right, gold and green wave at the bottom), 10 to an A4 sheet.
const NAME_CARD_SECTIONS = new Set(['management', 'technicians', 'drivers']);
const NAME_CARDS_PER_SHEET = 10;
const NAME_CARD_EMERGENCY = '+975 17 735 797 (HRO)';
const NC_GOLD = 'M0 115.5C90 109.5 177 123 252 112.5L252 144L0 144Z';
const NC_GREEN = 'M0 121.5C90 115.5 177 127.5 252 118.5L252 144L0 144Z';
const NC_PHONE =
  '<circle cx="18.375" cy="133.875" r="4.5" fill="none" stroke="#fff" stroke-width="0.75"/>' +
  '<path d="M20.562 134.947L20.562 135.603C20.563 135.733 20.515 135.842 20.419 135.929C20.323 136.016 20.210 136.054 20.081 136.041C19.401 135.963 18.773 135.737 18.200 135.363C17.665 135.023 17.227 134.585 16.887 134.050C16.513 133.477 16.287 132.849 16.209 132.169C16.196 132.040 16.234 131.927 16.321 131.831C16.408 131.735 16.517 131.687 16.647 131.688L17.303 131.688C17.412 131.686 17.508 131.721 17.591 131.792C17.675 131.862 17.724 131.952 17.741 132.059C17.763 132.256 17.828 132.453 17.894 132.650C17.955 132.826 17.919 132.980 17.784 133.109L17.500 133.394C17.817 133.952 18.255 134.389 18.812 134.706L19.097 134.422C19.232 134.296 19.385 134.267 19.556 134.334C19.753 134.400 19.950 134.466 20.147 134.488C20.255 134.504 20.344 134.554 20.415 134.637C20.485 134.720 20.520 134.816 20.519 134.925Z" fill="none" stroke="#fff" stroke-width="0.57" stroke-linecap="round" stroke-linejoin="round"/>';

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
   * Opens the cards ready to print one-sided on A4.
   * - Management, technicians and drivers/operators: the name card (Back B),
   *   3.5 x 2 in, ten to a sheet (2 x 5, 5 mm apart).
   * - Everyone else: the ID card, eight to a sheet (2 x 4, 5 mm apart), with
   *   the logo top-left, company name top-centre and QR top-right, then name,
   *   designation, EID and blood group, and the emergency contact strip.
   * Each kind goes on its own sheets.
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
    const nameCard = (i: number) => {
      const { person, bloodGroup } = cards[i];
      return `<svg class="ncw" viewBox="0 0 252 144"><path d="${NC_GOLD}" fill="#c79341"/><path d="${NC_GREEN}" fill="#2e7d32"/>${NC_PHONE}</svg>
        <img class="nclogo" src="${window.location.origin}/branding/logo-card.png" alt="Vajra" />
        <div class="ncco">VAJRA INFRATECH PTE. LTD.</div>
        <div class="ncbody">
          <div class="ncname">${escHtml(person.name)}</div>
          <div class="ncdesig"><b>Designation:</b> ${escHtml(person.detail || 'Staff')}</div>
          <div class="ncrow"><b>EID:</b> ${escHtml(person.eid || '________')}</div>
          <div class="ncrow"><b>Blood Group:</b> ${escHtml(bloodGroup.trim() || '____')}</div>
          <div class="ncrule"></div>
          <div class="ncrow"><b>Website:</b> infratech.vajra.bt</div>
        </div>
        <div class="ncqr">${qrs[i]}</div>
        <div class="ncem">Emergency Contact: ${NAME_CARD_EMERGENCY}</div>`;
    };
    const sectionOf = new Map<string, string>();
    data.sections.forEach((sec) => sec.people.forEach((p) => sectionOf.set(`${p.kind}:${p.id}`, sec.key)));
    const isNameCard = (i: number) => NAME_CARD_SECTIONS.has(sectionOf.get(`${cards[i].person.kind}:${cards[i].person.id}`) ?? '');
    const nameIdx = cards.map((_, i) => i).filter(isNameCard);
    const idIdx = cards.map((_, i) => i).filter((i) => !isNameCard(i));

    // ID cards: 2 x 4 of 252 x 165.6 pt, 14 pt (5 mm) apart, centred on A4.
    const LEFT = [38.5, 304.5];
    const TOP = [68.3, 247.9, 427.5, 607.1];
    // Name cards: 2 x 5 of 252 x 144 pt, 14 pt (5 mm) apart, centred on A4.
    const NC_TOP = [32.5, 190.5, 348.5, 506.5, 664.5];
    let pages = '';
    for (let s = 0; s < nameIdx.length; s += NAME_CARDS_PER_SHEET) {
      pages += `<section class="page">${nameIdx
        .slice(s, s + NAME_CARDS_PER_SHEET)
        .map((i, n) => `<div class="nc" style="left:${LEFT[n % 2]}pt;top:${NC_TOP[Math.floor(n / 2)]}pt">${nameCard(i)}</div>`)
        .join('')}</section>`;
    }
    for (let s = 0; s < idIdx.length; s += CARDS_PER_SHEET) {
      pages += `<section class="page">${idIdx
        .slice(s, s + CARDS_PER_SHEET)
        .map((i, n) => `<div class="card" style="left:${LEFT[n % 2]}pt;top:${TOP[Math.floor(n / 2)]}pt">${card(i)}</div>`)
        .join('')}</section>`;
    }
    const perSheet = [
      nameIdx.length ? `name cards ${NAME_CARDS_PER_SHEET} per sheet` : '',
      idIdx.length ? `ID cards ${CARDS_PER_SHEET} per sheet` : '',
    ].filter(Boolean).join(', ');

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
    @font-face { font-family: 'Poppins'; font-weight: 400; font-style: normal; src: url('${window.location.origin}/branding/fonts/poppins-latin-400-normal.woff2') format('woff2'); }
    @font-face { font-family: 'Poppins'; font-weight: 700; font-style: italic; src: url('${window.location.origin}/branding/fonts/poppins-latin-700-italic.woff2') format('woff2'); }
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
    /* Name card (Back B). A light outline shows where to cut. Shapes are SVG
       and the gold rule is a border, so it all prints even with "Background
       graphics" off. */
    .nc { position: absolute; width: 252pt; height: 144pt; overflow: hidden; background: #fff; outline: 0.5pt solid #c8c8c8; font-family: 'Poppins', Arial, sans-serif; color: #3b2618; }
    .nc > * { position: absolute; }
    .ncw { left: 0; top: 0; width: 252pt; height: 144pt; }
    .nclogo { left: 13.5pt; top: 6.8pt; width: 21pt; height: 28pt; object-fit: contain; }
    .ncco { left: 40.3pt; top: 12.7pt; right: 8pt; font-size: 9.38pt; line-height: 1.4; font-weight: 700; color: #1e4f22; white-space: nowrap; }
    .ncbody { left: 13.5pt; top: 38pt; width: 154pt; height: 66pt; display: flex; flex-direction: column; justify-content: space-between; }
    .ncname { font-size: 12pt; font-weight: 700; color: #2e7d32; white-space: nowrap; line-height: 1.25; text-transform: uppercase; }
    .ncdesig { font-size: 6.75pt; line-height: 1.3; }
    .ncrow { font-size: 6.38pt; line-height: 1.35; white-space: nowrap; }
    .ncdesig b, .ncrow b { font-weight: 700; }
    .ncrule { width: 21pt; border-top: 0.8pt solid #c79341; }
    .ncqr { left: 174pt; top: 34pt; width: 66pt; height: 66pt; border: 0.75pt solid #d9c9b8; border-radius: 4pt; display: flex; align-items: center; justify-content: center; }
    .ncqr svg { width: 61pt; height: 61pt; display: block; }
    .ncem { left: 29.2pt; top: 130.4pt; font-size: 5.2pt; line-height: 1.4; color: #fff; font-weight: 700; font-style: italic; white-space: nowrap; }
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
    <div><b>${escHtml(title)}</b><br />Print <b>one-sided</b> at <b>100%</b> (Actual size): ${perSheet}.</div>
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
      // Name cards: long names shrink to fit; designation keeps to two lines.
      document.querySelectorAll('.ncname').forEach(function (el) {
        var size = 12, max = el.parentElement.clientWidth;
        while (el.scrollWidth > max + 0.5 && size > 6) { size -= 0.25; el.style.fontSize = size + 'pt'; }
      });
      document.querySelectorAll('.ncdesig').forEach(function (el) {
        var size = 6.75;
        while (el.scrollHeight > parseFloat(getComputedStyle(el).lineHeight) * 2 + 1 && size > 5) { size -= 0.25; el.style.fontSize = size + 'pt'; }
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
    if (p.status === 'LEAVE' && (status === 'PRESENT' || status === 'LATE_PRESENT' || status === 'HALF_DAY')) {
      reason = (window.prompt(`${p.name} is on leave today. Why mark them ${status === 'LATE_PRESENT' ? 'Late Present' : status === 'HALF_DAY' ? 'Half Day' : 'Present'}? (Saved in the change log with your name.)`) || '').trim();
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
          <div className="meta">SOD: {data.sods.length ? data.sods.join(', ') : 'not set for this day'}</div>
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
                {count('PRESENT')} present · {count('LATE_PRESENT')} LP · {count('HALF_DAY')} half day · {count('LEAVE')} leave · {count('ON_TOUR')} tour · {count('ABSENT')} absent · {count(null)} blank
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
        const ncKeys = new Set(data.sections.filter((s) => NAME_CARD_SECTIONS.has(s.key)).flatMap((s) => s.people.map((p) => `${p.kind}:${p.id}`)));
        const ncCount = selectedPeople.filter((p) => ncKeys.has(`${p.kind}:${p.id}`)).length;
        const sheets = Math.ceil(ncCount / NAME_CARDS_PER_SHEET) + Math.ceil((selectedPeople.length - ncCount) / CARDS_PER_SHEET);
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
                  <div className="meta">One-sided on A4. Management, Technicians and Drivers / Operators print as name cards ({NAME_CARDS_PER_SHEET} per sheet); everyone else as ID cards ({CARDS_PER_SHEET} per sheet).</div>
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
          HALF_DAY: 'Half Day Employees',
          LEAVE: 'On Leave Employees',
          ON_TOUR: 'On Tour Employees',
          ABSENT: 'Absent Employees',
          BLANK: 'Not Marked Employees',
        };
        return (
          <div
            onClick={() => setChipFilter(null)}
            style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          >
            <div className="card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 820, width: '100%', maxHeight: '85vh', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <h3 style={{ margin: 0 }}>{titleMap[chipFilter] || chipFilter} ({rows.length})</h3>
                  <div className="meta">Date: {date}</div>
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => setChipFilter(null)}>Close</button>
              </div>

              {/* Search & filters */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: 10, background: '#f5f6f4', borderRadius: 8, fontSize: 12 }}>
                <input
                  type="text"
                  placeholder="Search name, EID, dept…"
                  value={chipSearch}
                  onChange={(e) => setChipSearch(e.target.value)}
                  style={{ width: 170, padding: '5px 8px' }}
                />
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
                  <option value="HALF_DAY">Half Day</option>
                  <option value="LEAVE">Leave</option>
                  <option value="ON_TOUR">On Tour</option>
                  <option value="ABSENT">Absent</option>
                  <option value="BLANK">Not Marked</option>
                </select>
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
                      <Chip label="Half Day" n={personHistory.summary.HALF_DAY ?? 0} fg="#00695c" bg="#d2efea" />
                      <Chip label="Leave" n={personHistory.summary.LEAVE} fg="#8a4b00" bg="#fce6c4" />
                      <Chip label="On Tour" n={personHistory.summary.ON_TOUR} fg="#5b1a87" bg="#eadcf5" />
                      <Chip label="Absent" n={personHistory.summary.ABSENT} fg="#8e1b1b" bg="#f8d7d7" />
                    </div>
                  )}
                  {personHistory.leaveBalance && (
                    <div className="meta" style={{ fontSize: 12.5 }}>
                      <b>{personHistory.leaveBalance.phaseLabel}</b>
                      {personHistory.leaveBalance.joiningDate ? ` · joined ${personHistory.leaveBalance.joiningDate}` : ''}
                      {personHistory.leaveBalance.workerLeave ? (
                        <> · Used this year: {workerLeaveUsed(personHistory.leaveBalance)}</>
                      ) : (
                        <>
                          {' '}
                          · Casual Leave left <b>{personHistory.leaveBalance.casualRemaining}d</b> · Earned Leave left <b>{personHistory.leaveBalance.earnedLeaveRemaining}d</b>
                        </>
                      )}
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

