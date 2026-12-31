'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import QRCode from 'qrcode';
import { ArrowLeft, CheckCircle2, Eye, FileText, MessageCircle, Plus, Printer, Trash2, UserCheck, XCircle } from 'lucide-react';
import LeaveBalances, { EmergencyTag, LeavePolicyModal, LeaveProfileModal, type BalancePerson } from '@/components/LeaveBalances';
import { LEAVE_POLICY, leaveTypeLabel, WORKER_LEAVE, workerLeaveUsed, type PersonLeaveBalance } from '@/lib/leavePolicy';
import { buildLeaveWhatsAppUrl } from '@/lib/leaveWhatsApp';
import OfficeLeaveForm from '@/components/OfficeLeaveForm';

type LeaveType = string;
type Department = { id: string; name: string; depth: number };

const fmtDate = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '—');
const calcDays = (from: string, to: string) => {
  if (!from || !to) return 0;
  const a = new Date(from);
  const b = new Date(to);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b < a) return 0;
  return Math.floor((b.getTime() - a.getTime()) / 86400000) + 1;
};

export default function LeaveManagementPage() {
  const { data: session } = useSession();
  const workerTypes = (session?.user as any)?.site === 'vcsc2'; // MSW, OJT, foreign workers and assistants have their own types there
  const [data, setData] = useState<{
    leaves: any[];
    departments: Department[];
    people: BalancePerson[];
    balances: Record<string, PersonLeaveBalance>;
    me: { id: string; name: string; isAdminOrDirector: boolean; canViewAll: boolean; canEditJoining: boolean };
  } | null>(null);
  const [view, setView] = useState<'requests' | 'balances'>('requests');
  const [showPolicy, setShowPolicy] = useState(false);
  const [profile, setProfile] = useState<BalancePerson | null>(null);
  const [showApply, setShowApply] = useState(false);
  const [applied, setApplied] = useState('');
  const [waSend, setWaSend] = useState<{ name: string; phone: string; url: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'pending' | 'all' | 'approved' | 'rejected'>('pending');
  const [search, setSearch] = useState('');
  const [filterDept, setFilterDept] = useState('all');
  const [filterType, setFilterType] = useState<'all' | LeaveType>('all');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [detailLeave, setDetailLeave] = useState<any | null>(null);

  // Review Modal state
  const [reviewItem, setReviewItem] = useState<{ leave: any; mode: 'supervisor' | 'final' } | null>(null);
  const [revFrom, setRevFrom] = useState('');
  const [revTo, setRevTo] = useState('');
  const [revNote, setRevNote] = useState('');
  const [revSaving, setRevSaving] = useState(false);
  const [revErr, setRevErr] = useState('');
  useEffect(() => setRevErr(''), [reviewItem]);

  const load = useCallback(async () => {
    const res = await fetch('/api/daily-attendance/leave');
    if (res.ok) {
      setData(await res.json());
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitReview(decision: string) {
    if (!reviewItem) return;
    setRevErr('');
    setRevSaving(true);
    try {
      const payload =
        reviewItem.mode === 'supervisor'
          ? {
              id: reviewItem.leave.id,
              action: 'supervisor_review',
              supervisorStatus: decision,
              approvedFromDate: revFrom,
              approvedToDate: revTo,
              supervisorNote: revNote,
            }
          : {
              id: reviewItem.leave.id,
              action: 'final_decision',
              finalStatus: decision,
              approvedFromDate: revFrom,
              approvedToDate: revTo,
              finalJustification: revNote,
            };
      const res = await fetch('/api/daily-attendance/leave', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const lv = reviewItem.leave;
        const mode = reviewItem.mode;
        setReviewItem(null);
        await load();
        // After GM/HRAD decides, offer a ready-typed WhatsApp message to the applicant.
        if (mode === 'final') {
          const url = buildLeaveWhatsAppUrl({
            phone: lv.applicantContact,
            applicantName: lv.applicantName,
            serialNo: lv.serialNo,
            statusText: decision === 'APPROVED' ? '✅ APPROVED' : '❌ NOT APPROVED',
            fromDate: revFrom,
            toDate: revTo,
            days: calcDays(revFrom, revTo),
            supervisorName: lv.supervisor?.name || lv.supervisorName || null,
            finalByName: data?.me.name || 'GM / HRAD',
            note: revNote.trim() || null,
          });
          if (url) setWaSend({ name: lv.applicantName, phone: lv.applicantContact, url });
        }
      } else {
        const d = await res.json().catch(() => ({}));
        setRevErr(d.error || 'Could not save the decision.');
      }
    } finally {
      setRevSaving(false);
    }
  }

  const balanceOf = (lv: any) => data?.balances[`${lv.subjectKind}:${lv.userId ?? lv.workerId ?? lv.driverVehicleId}`];
  const typeName = (lv: any) => leaveTypeLabel(lv.leaveType, balanceOf(lv)?.workerLeave);

  function printLeaveForm(lv: any) {
    const w = window.open('', '_blank', 'width=900,height=950');
    if (!w) {
      alert('Please allow pop-ups to print the Leave Form.');
      return;
    }
    const esc = (s: string) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const cb = (checked: boolean) => (checked ? '&#9745;' : '&#9744;');
    const supSigUrl =
      lv.supervisor?.id && (lv.supervisor.signatureMime || lv.supervisor.signatureUrl)
        ? `${window.location.origin}/api/signatures/${lv.supervisor.id}`
        : '';
    const finalSigUrl =
      lv.finalBy?.id && (lv.finalBy.signatureMime || lv.finalBy.signatureUrl)
        ? `${window.location.origin}/api/signatures/${lv.finalBy.id}`
        : '';

    const reqFrom = fmtDate(lv.fromDate);
    const reqTo = fmtDate(lv.toDate);
    const appFrom = fmtDate(lv.approvedFromDate);
    const appTo = fmtDate(lv.approvedToDate);
    const showPartialNote = lv.approvedDays && lv.approvedDays !== lv.totalDays;

    w.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Leave Form - ${esc(lv.applicantName)}</title>
  <style>
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: "Times New Roman", Times, serif; color: #111; margin: 0; padding: 18mm 18mm; background: #fff; font-size: 13px; position: relative; }
    .bg-watermark {
      position: fixed; inset: 0; margin: auto; width: 135mm; height: 135mm;
      object-fit: contain; opacity: 0.13; pointer-events: none; z-index: 0;
    }
    .page-content { position: relative; z-index: 1; }
    .toolbar { font-family: Arial, sans-serif; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center; background: #f3f4f6; padding: 10px 14px; border-radius: 8px; }
    .btn { background: #1b3a24; color: #fff; border: 0; border-radius: 6px; padding: 8px 16px; font-weight: 700; cursor: pointer; }
    .hdr { text-align: center; line-height: 1.35; margin-bottom: 14px; }
    .hdr .co { font-size: 16px; font-weight: 700; letter-spacing: 0.3px; }
    .hdr .sub { font-size: 12px; font-weight: 700; }
    .hdr .title { font-size: 14px; font-weight: 700; margin-top: 8px; }
    .hdr .code { font-size: 12.5px; font-weight: 700; text-decoration: underline; }
    table.form-tbl { width: 100%; border-collapse: collapse; margin-top: 10px; }
    table.form-tbl td, table.form-tbl th { border: 1px solid #222; padding: 8px 10px; vertical-align: top; }
    .lbl { font-weight: 700; }
    .sig-row { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 18px; }
    .sig-box { min-height: 105px; line-height: 1.5; }
    .sig-img { max-height: 44px; max-width: 160px; display: block; margin: 4px 0; object-fit: contain; }
    .note { font-style: italic; font-size: 11.5px; margin: 14px 0 12px; }
    .final-box { border: 1px solid #222; padding: 10px 12px; min-height: 140px; display: flex; flex-direction: column; justify-content: space-between; }
    .final-top { display: flex; gap: 80px; font-weight: 700; margin-bottom: 12px; }
    .final-bottom { text-align: right; font-weight: 700; margin-top: 24px; }
    @media print {
      body { padding: 0; }
      .no-print { display: none !important; }
      @page { size: A4 portrait; margin: 16mm; }
    }
  </style>
</head>
<body>
  <img class="bg-watermark" src="${window.location.origin}/branding/emblem-green.png" alt="Vajra Watermark" />
  <div class="page-content">
  <div class="toolbar no-print">
    <span><strong>Official Leave Form</strong> (VIPL_VCSC-2_FSS_FRM_LeaveForm)</span>
    <button class="btn" onclick="window.print()">Print / Save PDF</button>
  </div>
  <div class="hdr">
    <div class="co">VAJRA INFRATECH PTE. LTD.</div>
    <div class="sub">Company Registration Number/UEN: A2601433Z</div>
    <div class="sub">(Incorporated under the Company Act 2025 of Gelephu Mindfulness City, Bhutan)</div>
    <div class="title">LEAVE FORM</div>
    <div class="code">VIPL_VCSC-2_FSS_FRM_LeaveForm</div>
  </div>
  ${lv.serialNo ? `<div style="text-align:right;font-size:12px;font-weight:700;font-family:monospace;margin-bottom:4px;">Serial No: ${esc(lv.serialNo)}</div>` : ''}

  <table class="form-tbl">
    <tr>
      <td style="width:28%;" class="lbl">Type of leave applied:</td>
      <td>
        <div style="display:flex;gap:36px;flex-wrap:wrap;">
          ${(balanceOf(lv)?.workerLeave && WORKER_LEAVE.some((t) => t.type === lv.leaveType) ? WORKER_LEAVE : LEAVE_POLICY).map((p) => `<span>${cb(lv.leaveType === p.type || (p.type === 'CASUAL_LEAVE' && lv.leaveType === 'DAY_LEAVE') || (p.type === 'EARNED_LEAVE' && lv.leaveType === 'LONG_LEAVE'))} ${esc(p.label)}</span>`).join('')}
        </div>
        ${lv.emergencyOverride ? `<div style="margin-top:6px;"><b>Emergency:</b> ${esc(lv.overrideReason || '')}</div>` : ''}
      </td>
    </tr>
    <tr>
      <td class="lbl">
        <div>Duration of leave applied</div>
        <div style="margin-top:8px;">Total number of days:</div>
      </td>
      <td>
        <div style="display:flex;gap:48px;">
          <span><b>From:</b> ${esc(reqFrom)}</span>
          <span><b>To:</b> ${esc(reqTo)}</span>
        </div>
        <div style="margin-top:8px;">
          <b>${lv.totalDays} day(s)</b>
          ${showPartialNote ? ` &nbsp; | &nbsp; <b>Approved:</b> ${esc(appFrom)} to ${esc(appTo)} (<b>${lv.approvedDays} day(s)</b>)` : ''}
        </div>
      </td>
    </tr>
    <tr>
      <td colspan="2" style="height:84px;">
        <div class="lbl">Reasons for leave:</div>
        <div style="margin-top:6px;">${esc(lv.reason)}</div>
      </td>
    </tr>
  </table>

  <table class="form-tbl" style="margin-top:12px;">
    <tr>
      <td style="width:50%; line-height:1.7;">
        <div><b>Name of Applicant:</b> ${esc(lv.applicantName)}</div>
        <div><b>Designation:</b> ${esc(lv.applicantDetail || lv.department || '—')}</div>
        <div><b>Contact no.:</b> ${esc(lv.applicantContact || '—')}</div>
      </td>
      <td style="width:50%; line-height:1.7;">
        <div><b>Name of the Supervisor:</b> ${esc(lv.supervisor?.name || lv.supervisorName || '—')}</div>
        <div><b>Designation:</b> ${esc(lv.supervisor?.designation || lv.supervisorDetail || '—')}</div>
        <div><b>Contact no.:</b> ${esc(lv.supervisorContact || '—')}</div>
      </td>
    </tr>
  </table>

  <div class="sig-row">
    <div class="sig-box">
      <div class="lbl">Signature of applicant</div>
      ${lv.applicantSignature ? `<img class="sig-img" src="${lv.applicantSignature}" alt="Applicant Signature" />` : '<div style="height:36px;"></div>'}
      <div><b>Date:</b> ${esc(fmtDate(lv.createdAt))}</div>
      <div><b>Name:</b> ${esc(lv.filledByColleague && lv.colleagueName ? `${lv.colleagueName} (for ${lv.applicantName})` : lv.applicantName)}</div>
      <div><b>Contact no.:</b> ${esc(lv.filledByColleague && lv.colleagueContact ? lv.colleagueContact : lv.applicantContact || '—')}</div>
    </div>
    <div class="sig-box">
      <div class="lbl">Signature of Supervisor</div>
      ${supSigUrl && lv.supervisorStatus !== 'PENDING' ? `<img class="sig-img" src="${supSigUrl}" alt="Supervisor Signature" />` : '<div style="height:36px;"></div>'}
      <div><b>Date:</b> ${esc(fmtDate(lv.supervisorActionAt))}</div>
      <div style="margin-top:4px;display:flex;gap:20px;">
        <span>${cb(lv.supervisorStatus === 'RECOMMENDED' || lv.supervisorStatus === 'PARTIALLY_RECOMMENDED')} Recommended${lv.supervisorStatus === 'PARTIALLY_RECOMMENDED' ? ` (${lv.approvedDays}d)` : ''}</span>
        <span>${cb(lv.supervisorStatus === 'NOT_RECOMMENDED')} Not Recommended</span>
      </div>
      ${lv.supervisorNote ? `<div style="font-size:11.5px;margin-top:4px;"><b>Note:</b> ${esc(lv.supervisorNote)}</div>` : ''}
    </div>
  </div>

  <div class="note">
    *Note: If an employee is unable to sign due to illness, a colleague may fill the form on their behalf. The colleague must clearly print their own name, contact no. and sign.
  </div>

  <div class="final-box">
    <div>
      <div class="final-top">
        <span>${cb(lv.finalStatus === 'NOT_APPROVED')} Not Approved</span>
        <span>${cb(lv.finalStatus === 'APPROVED')} Approved</span>
      </div>
      <div><b>Justification:</b> ${esc(lv.finalJustification || '')}</div>
    </div>
    <div class="final-bottom">
      ${finalSigUrl && lv.finalStatus !== 'PENDING' ? `<img class="sig-img" style="margin-left:auto;" src="${finalSigUrl}" alt="GM/HRAD Signature" />` : ''}
      <div>Signature GM/HRAD</div>
    </div>
  </div>
  </div>
</body>
</html>`);
    w.document.close();
    w.focus();
  }

  async function printPortalQrPoster() {
    const portalUrl = `${window.location.origin}/apply-leave`;
    const qrUrl = await QRCode.toDataURL(portalUrl, { width: 420, margin: 2 });
    const w = window.open('', '_blank', 'width=820,height=920');
    if (!w) {
      alert('Please allow pop-ups to print the QR Poster.');
      return;
    }
    w.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Vajra Self-Service Leave QR Poster</title>
  <style>
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; padding: 20px; font-family: Arial, sans-serif; background: #f3f4f6; color: #111827; text-align: center; }
    .toolbar { max-width: 180mm; margin: 0 auto 14px; display: flex; justify-content: space-between; align-items: center; }
    .btn { background: #1b3a24; color: #fff; border: 0; border-radius: 8px; padding: 9px 18px; font-weight: 700; cursor: pointer; }
    .poster { max-width: 180mm; margin: 0 auto; background: #fff; border: 3px solid #1b3a24; border-radius: 16px; padding: 24px 20px; position: relative; overflow: hidden; }
    .hdr { background: #1b3a24; color: #fff; padding: 16px; border-radius: 10px; margin-bottom: 18px; }
    .qr { width: 300px; height: 300px; border: 2px solid #e5e7eb; border-radius: 12px; padding: 8px; background: #fff; }
    .steps { text-align: left; max-width: 440px; margin: 18px auto 0; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 10px; padding: 14px 18px; line-height: 1.65; font-size: 14px; }
    @media print {
      body { background: #fff; padding: 0; }
      .no-print { display: none !important; }
      @page { size: A4 portrait; margin: 15mm; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <b>Printable Self-Leave QR Poster (A4)</b>
    <button class="btn" onclick="window.print()">Print / Save PDF</button>
  </div>
  <div class="poster">
    <div class="hdr">
      <div style="font-size:20px;font-weight:800;letter-spacing:0.5px;">VAJRA INFRATECH PTE. LTD.</div>
      <div style="font-size:14px;margin-top:4px;opacity:0.9;">SELF-SERVICE LEAVE APPLICATION PORTAL</div>
    </div>
    <img class="qr" src="${qrUrl}" alt="Apply Leave QR" />
    <div style="font-size:18px;font-weight:800;color:#1b3a24;margin-top:12px;">SCAN TO APPLY FOR LEAVE &amp; CHECK STATUS</div>
    <div class="steps">
      <div><b>1.</b> Scan the QR code above using your phone camera.</div>
      <div><b>2.</b> Scan your <b>Employee ID Card QR</b> code to verify your identity.</div>
      <div><b>3.</b> Fill in leave dates and reason, and sign to submit. Your supervisor is filled in for you.</div>
      <div><b>4.</b> Open <b>Check My Status</b> on the same page to track approval.</div>
    </div>
  </div>
</body>
</html>`);
    w.document.close();
    w.focus();
  }

  if (loading || !data) {
    return <div className="card"><p className="meta">Loading Leave Requests…</p></div>;
  }

  const me = data.me;
  const supPendingCount = data.leaves.filter(
    (l) => l.supervisorStatus === 'PENDING' && l.finalStatus === 'PENDING' && (me.isAdminOrDirector || l.supervisorId === me.id)
  ).length;
  const finalPendingCount = me.isAdminOrDirector
    ? data.leaves.filter((l) => l.finalStatus === 'PENDING' && l.supervisorStatus !== 'PENDING').length
    : 0;

  const q = search.trim().toLowerCase();
  const filteredLeaves = data.leaves.filter((l) => {
    if (tab === 'pending') {
      const needsSup = l.supervisorStatus === 'PENDING' && l.finalStatus === 'PENDING' && (me.isAdminOrDirector || l.supervisorId === me.id);
      const needsFinal = me.isAdminOrDirector && l.finalStatus === 'PENDING';
      if (!needsSup && !needsFinal) return false;
    } else if (tab === 'approved' && l.finalStatus !== 'APPROVED') return false;
    else if (tab === 'rejected' && l.finalStatus !== 'NOT_APPROVED' && l.supervisorStatus !== 'NOT_RECOMMENDED') return false;

    if (filterDept !== 'all' && !l.unitIds.includes(filterDept)) return false;
    if (filterType !== 'all' && l.leaveType !== filterType) return false;
    if (filterFrom && fmtDate(l.toDate) < filterFrom) return false;
    if (filterTo && fmtDate(l.fromDate) > filterTo) return false;

    if (q) {
      const hay = `${l.applicantName} ${l.eid ?? ''} ${l.applicantDetail} ${l.department} ${l.reason} ${l.supervisorName} ${l.submittedBy?.name || ''} ${l.finalBy?.name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div>
      <div className="top-actions">
        <div>
          <h2 style={{ margin: 0 }}>Leave Applications</h2>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link href="/daily-attendance" className="btn btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <ArrowLeft size={15} /> Daily Attendance
          </Link>
          {(() => {
            const mine = data.people.find((p) => p.kind === 'USER' && p.id === me.id);
            return mine ? (
              <button type="button" className="btn btn-secondary" onClick={() => setProfile(mine)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <UserCheck size={15} /> My Leave Balance
              </button>
            ) : null;
          })()}
          <button type="button" className="btn btn-secondary" onClick={() => setShowPolicy(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <FileText size={15} /> Leave Policy
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => void printPortalQrPoster()} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Printer size={15} /> Print Leave QR Poster
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setShowApply(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Plus size={16} /> Apply Leave
          </button>
        </div>
      </div>

      {applied && (
        <div className="card" style={{ marginBottom: 14, background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534', fontSize: 13, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span>{applied}</span>
          <button type="button" className="btn btn-secondary" style={{ fontSize: 12 }} onClick={() => setApplied('')}>OK</button>
        </div>
      )}

      <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
        <button type="button" className={view === 'requests' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setView('requests')}>
          Leave Applications
        </button>
        <button type="button" className={view === 'balances' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setView('balances')}>
          Leave Balances
        </button>
      </div>

      {waSend && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 90, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div className="card" style={{ maxWidth: 440, width: '100%', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 12, padding: 20 }}>
            <h3 style={{ margin: 0, color: '#166534' }}>Let {waSend.name} know</h3>
            <div style={{ fontSize: 13 }}>
              The decision is saved. Open WhatsApp with the message already typed to <b>{waSend.phone}</b>, check it, and press send.
            </div>
            <a href={waSend.url} target="_blank" rel="noreferrer" onClick={() => setWaSend(null)} className="btn btn-primary" style={{ background: '#16a34a', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <MessageCircle size={16} /> Open WhatsApp
            </a>
            <button type="button" className="btn btn-secondary" style={{ fontSize: 12 }} onClick={() => setWaSend(null)}>
              Not now
            </button>
          </div>
        </div>
      )}

      {view === 'balances' && (
        <LeaveBalances people={data.people} balances={data.balances} leaves={data.leaves} onOpenPerson={setProfile} />
      )}

      {view === 'requests' && (
      <>

      {/* Notification Alert Banner */}
      {(supPendingCount > 0 || finalPendingCount > 0) && (
        <div className="card" style={{ marginBottom: 14, background: '#fffbeb', border: '1px solid #fde68a', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ fontSize: 13, color: '#92400e' }}>
            <b>Pending Notifications:</b>{' '}
            {supPendingCount > 0 && <span>{supPendingCount} request(s) waiting for Supervisor Review. </span>}
            {finalPendingCount > 0 && <span>{finalPendingCount} reviewed request(s) waiting for GM/HRAD Final Approval.</span>}
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => setTab('pending')} style={{ fontSize: 12 }}>
            View Pending
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="card" style={{ marginBottom: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className={tab === 'pending' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setTab('pending')}>
              Needs Action ({supPendingCount + finalPendingCount})
            </button>
            <button type="button" className={tab === 'all' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setTab('all')}>
              All ({data.leaves.length})
            </button>
            <button type="button" className={tab === 'approved' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setTab('approved')}>
              Approved
            </button>
            <button type="button" className={tab === 'rejected' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setTab('rejected')}>
              Not Approved
            </button>
          </div>
          <input type="text" placeholder="Search employee, applied by, reason…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 250 }} />
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
          <select value={filterDept} onChange={(e) => setFilterDept(e.target.value)} style={{ width: 'auto' }}>
            <option value="all">All Departments</option>
            {data.departments.map((d) => (
              <option key={d.id} value={d.id}>{'\u00A0\u00A0\u00A0'.repeat(d.depth) + d.name}</option>
            ))}
          </select>
          <select value={filterType} onChange={(e) => setFilterType(e.target.value as any)} style={{ width: 'auto' }}>
            <option value="all">All Leave Types</option>
            {LEAVE_POLICY.map((p) => (
              <option key={p.type} value={p.type}>{p.label}</option>
            ))}
            <option value="DAY_LEAVE">{workerTypes ? 'Day Leave' : 'Day leave (old)'}</option>
            <option value="LONG_LEAVE">{workerTypes ? 'Long Leave' : 'Long leave (old)'}</option>
          </select>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            From <input type="date" value={filterFrom} onChange={(e) => setFilterFrom(e.target.value)} style={{ width: 'auto' }} />
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            To <input type="date" value={filterTo} onChange={(e) => setFilterTo(e.target.value)} style={{ width: 'auto' }} />
          </label>
          {(filterDept !== 'all' || filterType !== 'all' || filterFrom || filterTo || search) && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: '4px 10px', fontSize: 11 }}
              onClick={() => {
                setFilterDept('all');
                setFilterType('all');
                setFilterFrom('');
                setFilterTo('');
                setSearch('');
              }}
            >
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* Leave Requests Table */}
      <div className="card table-scroll">
        <table className="plan-table">
          <thead>
            <tr>
              <th>Employee &amp; Applied By</th>
              <th>Type &amp; Reason</th>
              <th>Requested</th>
              <th>Approved / Changes</th>
              <th>Supervisor Review</th>
              <th>Final (GM/HRAD)</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredLeaves.length === 0 ? (
              <tr><td colSpan={7} className="meta" style={{ textAlign: 'center', padding: 24 }}>No leave applications in this view.</td></tr>
            ) : (
              filteredLeaves.map((lv) => {
                const canSupReview = lv.finalStatus === 'PENDING' && (me.isAdminOrDirector || lv.supervisorId === me.id);
                const canFinal = me.isAdminOrDirector && lv.finalStatus === 'PENDING' && lv.supervisorStatus !== 'PENDING';
                const wasModified = lv.approvedDays && lv.approvedDays !== lv.totalDays;
                return (
                  <tr key={lv.id}>
                    <td>
                      {(() => {
                        const person = data.people.find((p) => p.key === `${lv.subjectKind}:${lv.userId ?? lv.workerId ?? lv.driverVehicleId}`);
                        return person ? (
                          <button type="button" onClick={() => setProfile(person)} title="Leave balance and history" style={{ background: 'none', border: 0, padding: 0, fontWeight: 700, color: '#1b3a24', textDecoration: 'underline', cursor: 'pointer', textAlign: 'left', fontSize: 13 }}>
                            {lv.applicantName}
                          </button>
                        ) : (
                          <b>{lv.applicantName}</b>
                        );
                      })()}
                      <div className="meta">{[lv.applicantDetail || 'Staff', lv.department].filter(Boolean).join(' · ')}</div>
                      <div className="meta">
                        Applied by: <b>{lv.submittedBy?.name || lv.applicantName}</b> · {fmtDate(lv.createdAt)}
                      </div>
                      {lv.filledByColleague && <div className="meta" style={{ color: '#92400e' }}>Colleague: {lv.colleagueName}</div>}
                    </td>
                    <td>
                      <div>
                        <b>{typeName(lv)}</b>
                        {lv.emergencyOverride && <EmergencyTag />}
                      </div>
                      {lv.serialNo && <div style={{ fontSize: 11, fontFamily: 'monospace', color: '#1b3a24', fontWeight: 700 }}>{lv.serialNo}</div>}
                      <div className="meta" style={{ maxWidth: 180, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={lv.reason}>
                        {lv.reason}
                      </div>
                    </td>
                    <td>
                      <div><b>{lv.totalDays} day(s)</b></div>
                      <div className="meta">{fmtDate(lv.fromDate)} → {fmtDate(lv.toDate)}</div>
                    </td>
                    <td>
                      {lv.approvedDays ? (
                        <>
                          <b style={{ color: wasModified ? '#b45309' : '#15803d' }}>
                            {lv.approvedDays} day(s){wasModified ? ` (changed from ${lv.totalDays}d)` : ''}
                          </b>
                          <div className="meta">{fmtDate(lv.approvedFromDate)} → {fmtDate(lv.approvedToDate)}</div>
                        </>
                      ) : (
                        <span className="meta">—</span>
                      )}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600, fontSize: 12 }}>
                        {lv.supervisorStatus === 'PENDING' && <span style={{ color: '#b45309' }}>Pending ({lv.supervisor?.name || lv.supervisorName || 'Unassigned'})</span>}
                        {lv.supervisorStatus === 'RECOMMENDED' && <span style={{ color: '#15803d' }}>Recommended by {lv.supervisor?.name || lv.supervisorName}</span>}
                        {lv.supervisorStatus === 'PARTIALLY_RECOMMENDED' && <span style={{ color: '#1d4ed8' }}>Partial ({lv.approvedDays}/{lv.totalDays}d) by {lv.supervisor?.name || lv.supervisorName}</span>}
                        {lv.supervisorStatus === 'NOT_RECOMMENDED' && <span style={{ color: '#b91c1c' }}>Not Recommended by {lv.supervisor?.name || lv.supervisorName}</span>}
                      </div>
                      {lv.supervisorNote && <div className="meta">{lv.supervisorNote}</div>}
                    </td>
                    <td>
                      {lv.finalStatus === 'PENDING' && <span style={{ color: '#b45309', fontWeight: 600, fontSize: 12 }}>Pending</span>}
                      {lv.finalStatus === 'APPROVED' && <span style={{ color: '#15803d', fontWeight: 700, fontSize: 12 }}>Approved ✓</span>}
                      {lv.finalStatus === 'NOT_APPROVED' && <span style={{ color: '#b91c1c', fontWeight: 700, fontSize: 12 }}>Not Approved</span>}
                      {lv.finalBy?.name && <div className="meta">by {lv.finalBy.name} ({fmtDate(lv.finalActionAt)})</div>}
                      {lv.finalJustification && <div className="meta">{lv.finalJustification}</div>}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ padding: '4px 8px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                          onClick={() => setDetailLeave(lv)}
                        >
                          <Eye size={12} /> Details
                        </button>
                        {canSupReview && lv.supervisorStatus === 'PENDING' && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '4px 8px', fontSize: 11 }}
                            onClick={() => {
                              setRevFrom(fmtDate(lv.fromDate));
                              setRevTo(fmtDate(lv.toDate));
                              setRevNote('');
                              setReviewItem({ leave: lv, mode: 'supervisor' });
                            }}
                          >
                            Supervisor Review
                          </button>
                        )}
                        {canFinal && (
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ padding: '4px 8px', fontSize: 11 }}
                            onClick={() => {
                              setRevFrom(fmtDate(lv.approvedFromDate || lv.fromDate));
                              setRevTo(fmtDate(lv.approvedToDate || lv.toDate));
                              setRevNote('');
                              setReviewItem({ leave: lv, mode: 'final' });
                            }}
                          >
                            HR/GM Approve
                          </button>
                        )}
                        <button
                          type="button"
                          className={lv.finalStatus === 'APPROVED' ? 'btn btn-primary' : 'btn btn-secondary'}
                          style={{ padding: '4px 8px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                          onClick={() => printLeaveForm(lv)}
                        >
                          <Printer size={12} /> Print Form
                        </button>
                        {lv.finalStatus === 'PENDING' && (me.isAdminOrDirector || lv.submittedById === me.id || lv.supervisorId === me.id) && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '4px 8px', fontSize: 11, color: '#b91c1c', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                            onClick={async () => {
                              if (!confirm(`Cancel leave application for ${lv.applicantName}?`)) return;
                              const res = await fetch(`/api/daily-attendance/leave?id=${encodeURIComponent(lv.id)}`, { method: 'DELETE' });
                              if (res.ok) await load();
                            }}
                          >
                            <Trash2 size={12} /> Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      </>
      )}

      {/* Full Leave Details Modal */}
      {detailLeave && (
        <div onClick={() => setDetailLeave(null)} style={{ position: 'fixed', inset: 0, zIndex: 75, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div className="card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 620, width: '100%', maxHeight: '88vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0 }}>Leave Application Details — {detailLeave.applicantName}</h3>
              <button type="button" className="btn btn-secondary" onClick={() => setDetailLeave(null)}>Close</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, fontSize: 12.5, background: '#f8fafc', padding: 12, borderRadius: 8 }}>
              <div><b>Employee:</b> {detailLeave.applicantName}</div>
              <div><b>Department:</b> {detailLeave.department || '—'}</div>
              <div><b>Designation:</b> {detailLeave.applicantDetail || '—'}</div>
              <div><b>Contact:</b> {detailLeave.applicantContact || '—'}</div>
              <div><b>Leave Type:</b> {typeName(detailLeave)}</div>
              <div><b>Serial No:</b> {detailLeave.serialNo || '—'}</div>
              <div><b>Applied By:</b> {detailLeave.submittedBy?.name || detailLeave.applicantName} ({fmtDate(detailLeave.createdAt)})</div>
              <div><b>Requested Dates:</b> {fmtDate(detailLeave.fromDate)} → {fmtDate(detailLeave.toDate)} (<b>{detailLeave.totalDays}d</b>)</div>
              <div>
                <b>Approved Dates:</b>{' '}
                {detailLeave.approvedDays ? (
                  <span style={{ color: detailLeave.approvedDays < detailLeave.totalDays ? '#b45309' : '#15803d', fontWeight: 700 }}>
                    {fmtDate(detailLeave.approvedFromDate)} → {fmtDate(detailLeave.approvedToDate)} ({detailLeave.approvedDays}d)
                  </span>
                ) : 'Pending'}
              </div>
              <div style={{ gridColumn: '1 / -1' }}><b>Reason:</b> {detailLeave.reason}</div>
              {detailLeave.emergencyOverride && (
                <div style={{ gridColumn: '1 / -1', color: '#b91c1c' }}>
                  <b>Emergency (outside the leave policy):</b> {detailLeave.overrideReason || '—'}
                </div>
              )}
              {detailLeave.filledByColleague && (
                <div style={{ gridColumn: '1 / -1', color: '#92400e' }}>
                  <b>Filled by Colleague:</b> {detailLeave.colleagueName} ({detailLeave.colleagueContact || '—'})
                </div>
              )}
            </div>

            <div style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 12, fontSize: 12.5 }}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>1. Supervisor Review</div>
              <div><b>Supervisor:</b> {detailLeave.supervisor?.name || detailLeave.supervisorName || 'Unassigned'}</div>
              <div><b>Decision:</b> {detailLeave.supervisorStatus} {detailLeave.supervisorActionAt ? `on ${fmtDate(detailLeave.supervisorActionAt)}` : ''}</div>
              {detailLeave.supervisorNote && <div><b>Note:</b> {detailLeave.supervisorNote}</div>}
            </div>

            <div style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 12, fontSize: 12.5 }}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>2. Final Approval (GM / HRAD)</div>
              <div><b>Status:</b> {detailLeave.finalStatus}</div>
              {detailLeave.finalBy?.name && <div><b>Approved / Decided By:</b> {detailLeave.finalBy.name} on {fmtDate(detailLeave.finalActionAt)}</div>}
              {detailLeave.finalJustification && <div><b>Justification:</b> {detailLeave.finalJustification}</div>}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-primary" onClick={() => printLeaveForm(detailLeave)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Printer size={14} /> Print Official Form
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Supervisor / GM-HRAD Review Modal */}
      {reviewItem && (
        <div onClick={() => setReviewItem(null)} style={{ position: 'fixed', inset: 0, zIndex: 75, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div className="card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 500, width: '100%', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h3 style={{ margin: 0 }}>
              {reviewItem.mode === 'supervisor' ? 'Supervisor Review' : 'Final Approval (GM / HRAD)'} — {reviewItem.leave.applicantName}
            </h3>
            <div style={{ background: '#f8fafc', padding: 10, borderRadius: 8, fontSize: 12 }}>
              <div><b>Requested:</b> {fmtDate(reviewItem.leave.fromDate)} → {fmtDate(reviewItem.leave.toDate)} (<b>{reviewItem.leave.totalDays} days</b>)</div>
              <div style={{ marginTop: 4 }}><b>Reason:</b> {reviewItem.leave.reason}</div>
              {reviewItem.leave.emergencyOverride && (
                <div style={{ marginTop: 4, color: '#b91c1c' }}>
                  <b>Emergency, outside the leave policy:</b> {reviewItem.leave.overrideReason || '—'}
                </div>
              )}
              {(() => {
                const lv = reviewItem.leave;
                const bal = balanceOf(lv);
                if (!bal) return null;
                return (
                  <div style={{ marginTop: 4 }}>
                    <b>{bal.phaseLabel}</b> · {bal.workerLeave ? `Used this year: ${workerLeaveUsed(bal)}` : `Casual left ${bal.casualRemaining}d · Earned left ${bal.earnedLeaveRemaining}d`}
                  </div>
                );
              })()}
            </div>

            <div style={{ fontSize: 12, fontWeight: 600 }}>
              Approved Date Range (you can reduce days, e.g., 7 out of 10 days):
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8, marginTop: 6, alignItems: 'center' }}>
                <input type="date" value={revFrom} onChange={(e) => setRevFrom(e.target.value)} />
                <input type="date" value={revTo} onChange={(e) => setRevTo(e.target.value)} />
                <span style={{ fontWeight: 700, color: '#166534' }}>{calcDays(revFrom, revTo)}d</span>
              </div>
            </div>

            <label style={{ fontSize: 12, fontWeight: 600 }}>
              {reviewItem.mode === 'supervisor' ? 'Supervisor Note' : 'Justification'}
              <textarea rows={2} value={revNote} onChange={(e) => setRevNote(e.target.value)} placeholder="Optional remarks…" style={{ marginTop: 4 }} />
            </label>

            {revErr && <div style={{ color: '#b91c1c', fontSize: 13 }}>{revErr}</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setReviewItem(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={revSaving}
                style={{ color: '#b91c1c' }}
                onClick={() => submitReview(reviewItem.mode === 'supervisor' ? 'NOT_RECOMMENDED' : 'NOT_APPROVED')}
              >
                <XCircle size={14} style={{ marginRight: 4 }} />
                {reviewItem.mode === 'supervisor' ? 'Not Recommended' : 'Not Approved'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={revSaving}
                onClick={() => submitReview(reviewItem.mode === 'supervisor' ? 'RECOMMENDED' : 'APPROVED')}
              >
                <CheckCircle2 size={14} style={{ marginRight: 4 }} />
                {reviewItem.mode === 'supervisor'
                  ? `Recommend (${calcDays(revFrom, revTo)}d)`
                  : `Approve (${calcDays(revFrom, revTo)}d)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {showApply && (
        <OfficeLeaveForm
          onClose={() => setShowApply(false)}
          onSaved={async (serialNo) => {
            setShowApply(false);
            setApplied(`Leave application${serialNo ? ` ${serialNo}` : ''} submitted. It has gone to the supervisor for review.`);
            setView('requests');
            setTab('all');
            await load();
          }}
        />
      )}
      {showPolicy && <LeavePolicyModal workerTypes={workerTypes} onClose={() => setShowPolicy(false)} />}
      {profile && (
        <LeaveProfileModal
          key={profile.key}
          person={profile}
          bal={data.balances[profile.key]}
          leaves={data.leaves}
          canEditJoining={me.canEditJoining}
          onClose={() => setProfile(null)}
          onOpenLeave={(lv) => {
            setProfile(null);
            setDetailLeave(data.leaves.find((x) => x.id === lv.id) ?? lv);
          }}
          onSaved={load}
        />
      )}
    </div>
  );
}
