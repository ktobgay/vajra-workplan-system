'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import ExcelJS from 'exceljs';
import { DateField, MonthField } from '@/components/DateField';
import { toLocalISODate } from '@/lib/format';
import {
  carriedForward,
  openingBalanceOf,
  type ImprestDefaults,
  type ImprestEntry,
  type ImprestLedgerData,
  type ImprestMonthMeta,
  type ImprestRequisition,
  type ImprestRequisitionItem,
} from '@/lib/imprestTypes';

const today = () => toLocalISODate(new Date());
const lastDayOf = (month: string) => new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
/** A photo's bill can also be opened as a PDF page (made by the server). */
const billPdfOf = (url?: string) => (url?.endsWith('.jpg') ? url.replace(/\.jpg$/, '.pdf') : undefined);

const DEFAULT_EXPENSE_GROUPS = [
  'Operational Expenses',
  'Staff Welfare Expenses',
  'Hospitality & Entertainment Expenses',
  'Administrative Expenses',
  'Utility Expenses',
  'Site & Construction Expenses',
  'Travel & Conveyance',
  'Maintenance & Repairs',
  'Miscellaneous Expenses',
];

const DEPARTMENT_OPTIONS = [
  'Office',
  'Admin',
  'Accounts',
  'Store & Procurement',
  'Civil / Site',
  'Electrical',
  'Mechanical / Workshop',
  'IT',
  'HR',
  'Guest House',
  'Kitchen / Canteen',
  'Other',
];

const UNIT_OPTIONS = ['Nos', 'Pcs', 'Box', 'Ream', 'Packet', 'Set', 'Kg', 'Ltr', 'Mtr', 'Roll', 'Bottle'];

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatNu(n: number) {
  return `Nu. ${Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDateDisplay(iso: string) {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatMonthTitle(monthKey: string) {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) return monthKey;
  const idx = Number(m[2]) - 1;
  const name = MONTH_NAMES[idx] ?? m[2];
  return `${name}, ${m[1]}`;
}

function escapeHtml(s: string) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function FilterDropdown({
  value,
  options,
  onChange,
  width,
}: {
  value: string;
  options: { value: string; label: string; dotColor?: string; rightText?: string }[];
  onChange: (val: string) => void;
  width?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value) ?? options[0];

  return (
    <div style={{ position: 'relative', width: width || '100%' }}>
      {open && (
        <div
          onClick={() => setOpen(false)}
          style={{ position: 'fixed', inset: 0, zIndex: 40 }}
        />
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          height: 38,
          width: '100%',
          padding: '0 12px',
          borderRadius: 10,
          border: open ? '1.5px solid var(--color-primary-green)' : '1px solid var(--border-strong)',
          background: '#fff',
          fontSize: 13.5,
          fontWeight: 600,
          color: 'var(--text-main)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          cursor: 'pointer',
          boxShadow: open ? 'var(--ring)' : 'none',
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: 7, overflow: 'hidden' }}>
          {selected?.dotColor && (
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: 999,
                background: selected.dotColor,
                flexShrink: 0,
              }}
            />
          )}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {selected?.label}
          </span>
        </span>
        <span style={{ fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
          {open ? '▲' : '▼'}
        </span>
      </button>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: 0,
            minWidth: '100%',
            width: 'max-content',
            maxWidth: 360,
            maxHeight: 300,
            overflowY: 'auto',
            background: '#fff',
            border: '1px solid var(--border)',
            borderRadius: 12,
            boxShadow: 'var(--shadow-pop)',
            padding: 6,
            zIndex: 50,
            display: 'grid',
            gap: 2,
          }}
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  width: '100%',
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: 'none',
                  background: active ? 'var(--green-50)' : 'transparent',
                  color: active ? 'var(--color-dark-forest)' : 'var(--text-main)',
                  fontSize: 13,
                  fontWeight: active ? 700 : 500,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {opt.dotColor && (
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 999,
                        background: opt.dotColor,
                        flexShrink: 0,
                      }}
                    />
                  )}
                  <span>{opt.label}</span>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  {opt.rightText && (
                    <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)' }}>
                      {opt.rightText}
                    </span>
                  )}
                  {active && (
                    <span style={{ color: 'var(--color-primary-green)', fontWeight: 800 }}>✓</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const EXPENSE_COLOR_MAP: Record<string, { bg: string; rowBg: string; text: string; border: string }> = {
  'Operational Expenses': { bg: '#dbeafe', rowBg: '#f4f8ff', text: '#1d4ed8', border: '#93c5fd' },
  'Staff Welfare Expenses': { bg: '#fef3c7', rowBg: '#fffbeb', text: '#b45309', border: '#fcd34d' },
  'Hospitality & Entertainment Expenses': { bg: '#fce7f3', rowBg: '#fdf2f8', text: '#be185d', border: '#f9a8d4' },
  'Administrative Expenses': { bg: '#ede9fe', rowBg: '#f7f5ff', text: '#6d28d9', border: '#c4b5fd' },
  'Utility Expenses': { bg: '#cffafe', rowBg: '#f0fdff', text: '#0e7490', border: '#67e8f9' },
  'Labour Advance': { bg: '#ffedd5', rowBg: '#fff7ed', text: '#c2410c', border: '#fdba74' },
  'Site & Construction Expenses': { bg: '#dcfce7', rowBg: '#f0fdf4', text: '#15803d', border: '#86efac' },
  'Travelling Allowance': { bg: '#e0e7ff', rowBg: '#f5f7ff', text: '#4338ca', border: '#a5b4fc' },
  'Travelling Expenses': { bg: '#fae8ff', rowBg: '#fdf4ff', text: '#a21caf', border: '#f0abfc' },
  'Special Day Expenses': { bg: '#ffe4e6', rowBg: '#fff1f2', text: '#be123c', border: '#fda4af' },
  'Taxes,Statutory and Govt. Duties': { bg: '#fef9c3', rowBg: '#fefce8', text: '#854d0e', border: '#fde047' },
};

const FALLBACK_PALETTE = [
  { bg: '#e0f2fe', rowBg: '#f0f9ff', text: '#0369a1', border: '#7dd3fc' },
  { bg: '#f3e8ff', rowBg: '#faf5ff', text: '#7e22ce', border: '#d8b4fe' },
  { bg: '#ccfbf1', rowBg: '#f0fdfa', text: '#0f766e', border: '#5eead4' },
  { bg: '#fef3c7', rowBg: '#fffbeb', text: '#b45309', border: '#fcd34d' },
  { bg: '#ffe4e6', rowBg: '#fff1f2', text: '#be123c', border: '#fda4af' },
];

function getExpenseStyle(group: string) {
  if (!group) return { bg: '#f1f5f9', rowBg: '#ffffff', text: '#334155', border: '#cbd5e1' };
  if (EXPENSE_COLOR_MAP[group]) return EXPENSE_COLOR_MAP[group];
  let hash = 0;
  for (let i = 0; i < group.length; i++) hash = (hash * 31 + group.charCodeAt(i)) | 0;
  return FALLBACK_PALETTE[Math.abs(hash) % FALLBACK_PALETTE.length];
}

function DateRangeDropdown({
  dateFrom,
  dateTo,
  selectedMonth,
  onChange,
}: {
  dateFrom: string;
  dateTo: string;
  selectedMonth: string;
  onChange: (from: string, to: string) => void;
}) {
  const [open, setOpen] = useState(false);

  const label =
    dateFrom && dateTo
      ? `${formatDateDisplay(dateFrom)} - ${formatDateDisplay(dateTo)}`
      : dateFrom
        ? `From ${formatDateDisplay(dateFrom)}`
        : dateTo
          ? `Till ${formatDateDisplay(dateTo)}`
          : 'All Dates';

  const hasFilter = Boolean(dateFrom || dateTo);

  function applyPreset(preset: 'ALL' | 'FIRST_HALF' | 'SECOND_HALF' | 'LAST_7') {
    if (preset === 'ALL') {
      onChange('', '');
      setOpen(false);
      return;
    }
    if (preset === 'FIRST_HALF') {
      onChange(`${selectedMonth}-01`, `${selectedMonth}-15`);
      setOpen(false);
      return;
    }
    if (preset === 'SECOND_HALF') {
      onChange(`${selectedMonth}-16`, `${selectedMonth}-${lastDayOf(selectedMonth)}`);
      setOpen(false);
      return;
    }
    const now = new Date();
    const to = toLocalISODate(now);
    const fromD = toLocalISODate(new Date(now.getTime() - 6 * 86400000));
    onChange(fromD, to);
    setOpen(false);
  }

  return (
    <div style={{ position: 'relative' }}>
      {open && (
        <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          height: 38,
          padding: '0 12px',
          borderRadius: 10,
          border: open
            ? '1.5px solid var(--color-primary-green)'
            : hasFilter
              ? '1.5px solid var(--color-primary-green)'
              : '1px solid var(--border-strong)',
          background: hasFilter ? 'var(--green-50)' : '#fff',
          fontSize: 13.5,
          fontWeight: 600,
          color: hasFilter ? 'var(--color-dark-forest)' : 'var(--text-main)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
          boxShadow: open ? 'var(--ring)' : 'none',
        }}
      >
        <span>{label}</span>
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            right: 0,
            width: 290,
            maxWidth: 'calc(100vw - 28px)',
            background: '#fff',
            border: '1px solid var(--border)',
            borderRadius: 12,
            boxShadow: 'var(--shadow-pop)',
            padding: 12,
            zIndex: 50,
            display: 'grid',
            gap: 10,
          }}
        >
          <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
            Quick Date Presets
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <button
              type="button"
              onClick={() => applyPreset('ALL')}
              className="btn btn-secondary"
              style={{ padding: '6px 8px', fontSize: 12 }}
            >
              All Dates
            </button>
            <button
              type="button"
              onClick={() => applyPreset('LAST_7')}
              className="btn btn-secondary"
              style={{ padding: '6px 8px', fontSize: 12 }}
            >
              Last 7 Days
            </button>
            <button
              type="button"
              onClick={() => applyPreset('FIRST_HALF')}
              className="btn btn-secondary"
              style={{ padding: '6px 8px', fontSize: 12 }}
            >
              1st – 15th
            </button>
            <button
              type="button"
              onClick={() => applyPreset('SECOND_HALF')}
              className="btn btn-secondary"
              style={{ padding: '6px 8px', fontSize: 12 }}
            >
              16th – End
            </button>
          </div>

          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10, display: 'grid', gap: 8 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label style={{ fontSize: 11.5 }}>From Date</label>
              <DateField value={dateFrom} onChange={(v) => onChange(v, dateTo)} clearable />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label style={{ fontSize: 11.5 }}>To Date</label>
              <DateField value={dateTo} onChange={(v) => onChange(dateFrom, v)} clearable />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, paddingTop: 4 }}>
            <button
              type="button"
              onClick={() => {
                onChange('', '');
                setOpen(false);
              }}
              className="btn btn-secondary"
              style={{ padding: '6px 12px', fontSize: 12 }}
            >
              Reset
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="btn btn-primary"
              style={{ padding: '6px 14px', fontSize: 12 }}
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const modalBackdropStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 90,
  background: 'rgba(15, 42, 20, 0.45)',
  backdropFilter: 'blur(3px)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 16,
};

const modalBoxStyle: React.CSSProperties = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius)',
  boxShadow: 'var(--shadow-pop)',
  width: '100%',
  maxWidth: 680,
  maxHeight: '92dvh',
  overflowY: 'auto',
  padding: '16px',
};

export default function AccountsImprestClient() {
  const [ledger, setLedger] = useState<ImprestLedgerData>({
    entries: [],
    monthMeta: {},
    requisitions: [],
  });
  // Project name, form code and section of the signed-in site; `me` fills in the names.
  const [defaults, setDefaults] = useState<ImprestDefaults>({ projectName: '', formCode: '', section: '' });
  const [me, setMe] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [activeTab, setActiveTab] = useState<'statement' | 'requisition'>('statement');
  const [selectedMonth, setSelectedMonth] = useState(() => {
    return today().slice(0, 7);
  });

  // Statement filters, pagination & view mode
  const [searchText, setSearchText] = useState('');
  const [filterExpense, setFilterExpense] = useState('ALL');
  const [filterType, setFilterType] = useState<'ALL' | 'PAYMENT' | 'CASH_RECEIVED'>('ALL');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'card'>('list');

  useEffect(() => {
    try {
      const saved = localStorage.getItem('accounts_imprest_view_mode');
      if (saved === 'list' || saved === 'card') {
        setViewMode(saved);
        return;
      }
    } catch {
      // ignore storage errors
    }
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setViewMode('card');
    }
  }, []);

  function updateViewMode(mode: 'list' | 'card') {
    setViewMode(mode);
    try {
      localStorage.setItem('accounts_imprest_view_mode', mode);
    } catch {
      // ignore storage errors
    }
  }
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [showAllGroups, setShowAllGroups] = useState(false);
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');

  // Entry modal state
  const [showEntryModal, setShowEntryModal] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [customExpenseMode, setCustomExpenseMode] = useState(false);
  const [customSectionMode, setCustomSectionMode] = useState(false);
  const [entryForm, setEntryForm] = useState({
    entryType: 'PAYMENT' as 'PAYMENT' | 'CASH_RECEIVED',
    expenses: 'Operational Expenses',
    ledgerHead: '',
    narration: '',
    date: today(),
    invoiceNo: '',
    section: '',
    amountReceived: '',
    payment: '',
    remarks: '',
    category: '',
    billUrl: '',
    billFileName: '',
  });

  // Bill Attachment, Live Camera & Viewer state
  const [uploadingBill, setUploadingBill] = useState(false);
  const [viewerMode, setViewerMode] = useState<'pdf' | 'original'>('original');
  const [billViewerEntry, setBillViewerEntry] = useState<ImprestEntry | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [canLiveCam, setCanLiveCam] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    setCanLiveCam(
      typeof window !== 'undefined' &&
        window.isSecureContext &&
        typeof navigator !== 'undefined' &&
        typeof navigator.mediaDevices?.getUserMedia === 'function'
    );
  }, []);

  // Month settings modal
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [metaForm, setMetaForm] = useState<ImprestMonthMeta>({
    monthKey: today().slice(0, 7),
    openingBalance: 0,
    projectName: '',
    formCode: '',
    preparedBy: '',
    verifiedBy: '',
    checkedBy: '',
    approvedBy: '',
  });

  // Unified Export modal state
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportOpts, setExportOpts] = useState({
    format: 'excel' as 'excel' | 'pdf',
    entryType: 'ALL' as 'ALL' | 'PAYMENT' | 'CASH_RECEIVED',
    expenseGroup: 'ALL',
    dateFrom: '',
    dateTo: '',
    includeSignatures: true,
  });

  // Requisition filters
  const [reqSearch, setReqSearch] = useState('');
  const [reqDeptFilter, setReqDeptFilter] = useState('ALL');
  const [reqDateFrom, setReqDateFrom] = useState('');
  const [reqDateTo, setReqDateTo] = useState('');

  // Requisition Form state
  function nextReqNo(count: number) {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return `REQ-${ym}-${String(count + 1).padStart(3, '0')}`;
  }

  const [reqForm, setReqForm] = useState<{
    id: string;
    reqNo: string;
    reqDate: string;
    projectName: string;
    section: string;
    requestedBy: string;
    designation: string;
    urgency: 'Normal' | 'Urgent' | 'Emergency';
    paymentMode: 'Cash Imprest' | 'Bank Transfer' | 'Cheque';
    purpose: string;
    preparedBy: string;
    checkedBy: string;
    approvedBy: string;
    status: 'Draft' | 'Submitted' | 'Approved';
    items: ImprestRequisitionItem[];
  }>({
    id: '',
    reqNo: nextReqNo(0),
    reqDate: today(),
    projectName: '',
    section: 'Office',
    requestedBy: '',
    designation: '',
    urgency: 'Normal',
    paymentMode: 'Cash Imprest',
    purpose: '',
    preparedBy: '',
    checkedBy: '',
    approvedBy: '',
    status: 'Submitted',
    items: [
      {
        id: 'rit_1',
        itemName: '',
        qty: 1,
        unit: 'Nos',
        rate: 0,
        expenses: 'Administrative Expenses',
        ledgerHead: 'Office supply',
        description: '',
        estimatedAmount: 0,
        remarks: '',
      },
    ],
  });

  function showMsg(type: 'ok' | 'err', text: string) {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  }

  async function loadData() {
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetch('/api/accounts/imprest', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setLedger(data.ledger);
      setDefaults(data.defaults);
      setMe(data.me);
      setReqForm((f) => ({
        ...f,
        reqNo: f.id ? f.reqNo : nextReqNo(data.ledger.requisitions.length),
        projectName: f.projectName || data.defaults.projectName,
        requestedBy: f.requestedBy || data.me,
        preparedBy: f.preparedBy || data.me,
      }));
    } catch (e: any) {
      setLoadError(e?.message || 'Could not load the imprest ledger.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  // What the months before leave over; null when there is nothing before this month.
  const prevClosingBalance = useMemo(() => {
    const any = ledger.entries.some((e) => e.monthKey < selectedMonth) || Object.values(ledger.monthMeta).some((m) => m.monthKey < selectedMonth && m.openingBalance != null);
    return any ? carriedForward(ledger, selectedMonth) : null;
  }, [ledger, selectedMonth]);

  const currentMeta: ImprestMonthMeta = useMemo(() => {
    const saved = ledger.monthMeta[selectedMonth];
    if (saved) return { ...saved, openingBalance: openingBalanceOf(ledger, selectedMonth) };
    return {
      monthKey: selectedMonth,
      openingBalance: prevClosingBalance ?? 0,
      projectName: defaults.projectName,
      formCode: defaults.formCode,
      preparedBy: '',
      verifiedBy: '',
      checkedBy: '',
      approvedBy: '',
    };
  }, [ledger, selectedMonth, prevClosingBalance, defaults]);

  useEffect(() => {
    setMetaForm(currentMeta);
  }, [currentMeta]);

  const monthRows = useMemo(() => {
    const raw = ledger.entries
      .filter((e) => e.monthKey === selectedMonth)
      .sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return a.createdAt.localeCompare(b.createdAt);
      });

    let running = Number(currentMeta.openingBalance || 0);
    let sl = 0;
    return raw.map((e) => {
      const prevBalance = running;
      running = running + Number(e.amountReceived || 0) - Number(e.payment || 0);
      if (e.entryType === 'PAYMENT') sl += 1;
      return {
        ...e,
        slNo: e.entryType === 'PAYMENT' ? sl : null,
        prevBalance,
        runningBalance: running,
      };
    });
  }, [ledger.entries, selectedMonth, currentMeta.openingBalance]);

  const monthTotals = useMemo(() => {
    const opening = Number(currentMeta.openingBalance || 0);
    const totalReceived = monthRows.reduce((s, r) => s + Number(r.amountReceived || 0), 0);
    const totalPayment = monthRows.reduce((s, r) => s + Number(r.payment || 0), 0);
    const closing = opening + totalReceived - totalPayment;
    return { opening, totalReceived, totalPayment, closing };
  }, [monthRows, currentMeta.openingBalance]);

  const dateFilteredRows = useMemo(() => {
    return monthRows.filter((r) => {
      if (filterDateFrom && r.date < filterDateFrom) return false;
      if (filterDateTo && r.date > filterDateTo) return false;
      return true;
    });
  }, [monthRows, filterDateFrom, filterDateTo]);

  const displayTotals = useMemo(() => {
    let opening = Number(currentMeta.openingBalance || 0);
    if (filterDateFrom) {
      for (const r of monthRows) {
        if (r.date < filterDateFrom) {
          opening += Number(r.amountReceived || 0) - Number(r.payment || 0);
        }
      }
    }
    const totalReceived = dateFilteredRows.reduce((s, r) => s + Number(r.amountReceived || 0), 0);
    const totalPayment = dateFilteredRows.reduce((s, r) => s + Number(r.payment || 0), 0);
    const closing = opening + totalReceived - totalPayment;
    return { opening, totalReceived, totalPayment, closing };
  }, [monthRows, dateFilteredRows, currentMeta.openingBalance, filterDateFrom]);

  const expenseBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of dateFilteredRows) {
      if (r.entryType === 'PAYMENT' && r.payment > 0) {
        const key = r.expenses || 'Uncategorized';
        map.set(key, (map.get(key) ?? 0) + r.payment);
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [dateFilteredRows]);

  const expenseOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_EXPENSE_GROUPS);
    for (const r of monthRows) {
      if (r.expenses) set.add(r.expenses);
    }
    return Array.from(set);
  }, [monthRows]);

  const ledgerHeadSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const r of ledger.entries) {
      if (r.ledgerHead) set.add(r.ledgerHead);
    }
    return Array.from(set).sort();
  }, [ledger.entries]);

  const sectionSuggestions = useMemo(() => {
    const set = new Set<string>([defaults.section]);
    for (const r of ledger.entries) {
      if (r.section) set.add(r.section);
    }
    return Array.from(set);
  }, [ledger.entries]);

  const filteredRows = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const matched = monthRows.filter((r) => {
      if (filterType !== 'ALL' && r.entryType !== filterType) return false;
      if (filterExpense !== 'ALL' && r.expenses !== filterExpense) return false;
      if (filterDateFrom && r.date < filterDateFrom) return false;
      if (filterDateTo && r.date > filterDateTo) return false;
      if (!q) return true;
      return (
        r.expenses.toLowerCase().includes(q) ||
        r.ledgerHead.toLowerCase().includes(q) ||
        r.narration.toLowerCase().includes(q) ||
        r.invoiceNo.toLowerCase().includes(q) ||
        r.section.toLowerCase().includes(q) ||
        r.remarks.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q)
      );
    });
    return sortOrder === 'newest' ? [...matched].reverse() : matched;
  }, [monthRows, searchText, filterType, filterExpense, filterDateFrom, filterDateTo, sortOrder]);

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedMonth, searchText, filterType, filterExpense, filterDateFrom, filterDateTo, pageSize, sortOrder]);

  const totalPages = useMemo(() => {
    if (pageSize <= 0) return 1;
    return Math.max(1, Math.ceil(filteredRows.length / pageSize));
  }, [filteredRows.length, pageSize]);

  const pagedRows = useMemo(() => {
    if (pageSize <= 0) return filteredRows;
    const safePage = Math.min(currentPage, totalPages);
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, currentPage, totalPages, pageSize]);

  async function postApi(payload: Record<string, any>) {
    setSaving(true);
    try {
      const res = await fetch('/api/accounts/imprest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showMsg('err', data.error || 'Operation failed');
        return null;
      }
      if (data.ledger) setLedger(data.ledger);
      return data;
    } catch {
      showMsg('err', 'Network error while saving.');
      return null;
    } finally {
      setSaving(false);
    }
  }

  function nextAutoInvoiceNo(type: 'PAYMENT' | 'CASH_RECEIVED', monthKey: string) {
    const prefix = type === 'CASH_RECEIVED' ? 'VIPL' : `INV-${monthKey.replace('-', '')}`;
    const count = monthRows.filter((r) => r.entryType === type).length + 1;
    return `${prefix}-${String(count).padStart(3, '0')}`;
  }

  function openAddEntry(type: 'PAYMENT' | 'CASH_RECEIVED' = 'PAYMENT') {
    setEditingEntryId(null);
    setCustomExpenseMode(false);
    setCustomSectionMode(false);
    setEntryForm({
      entryType: type,
      expenses: type === 'CASH_RECEIVED' ? '' : 'Operational Expenses',
      ledgerHead: type === 'CASH_RECEIVED' ? 'Cash Received' : '',
      narration: type === 'CASH_RECEIVED' ? 'Being the cash received from head office' : '',
      date: selectedMonth === today().slice(0, 7) ? today() : `${selectedMonth}-01`,
      invoiceNo: nextAutoInvoiceNo(type, selectedMonth),
      section: defaults.section,
      amountReceived: '',
      payment: '',
      remarks: '',
      category: '',
      billUrl: '',
      billFileName: '',
    });
    setShowEntryModal(true);
  }

  function openEditEntry(row: ImprestEntry) {
    setEditingEntryId(row.id);
    setCustomExpenseMode(Boolean(row.expenses && !expenseOptions.includes(row.expenses)));
    setCustomSectionMode(Boolean(row.section && !sectionSuggestions.includes(row.section)));
    setEntryForm({
      entryType: row.entryType,
      expenses: row.expenses,
      ledgerHead: row.ledgerHead,
      narration: row.narration,
      date: row.date,
      invoiceNo: row.invoiceNo,
      section: row.section || defaults.section,
      amountReceived: row.amountReceived ? String(row.amountReceived) : '',
      payment: row.payment ? String(row.payment) : '',
      remarks: row.remarks,
      category: row.category,
      billUrl: row.billUrl || '',
      billFileName: row.billFileName || '',
    });
    setShowEntryModal(true);
  }

  function openCopyEntry(row: ImprestEntry) {
    setEditingEntryId(null);
    setCustomExpenseMode(Boolean(row.expenses && !expenseOptions.includes(row.expenses)));
    setCustomSectionMode(Boolean(row.section && !sectionSuggestions.includes(row.section)));
    setEntryForm({
      entryType: row.entryType,
      expenses: row.expenses,
      ledgerHead: row.ledgerHead,
      narration: row.narration,
      date: row.date,
      invoiceNo: nextAutoInvoiceNo(row.entryType, row.date ? row.date.slice(0, 7) : selectedMonth),
      section: row.section || defaults.section,
      amountReceived: '',
      payment: '',
      remarks: row.remarks,
      category: row.category,
      billUrl: '',
      billFileName: '',
    });
    setShowEntryModal(true);
  }

  function applyQuickTemplate(tpl: 'FUEL' | 'WELFARE' | 'SITE' | 'UTILITY' | 'CASH') {
    if (tpl === 'CASH') {
      setCustomExpenseMode(false);
      setEntryForm((prev) => ({
        ...prev,
        entryType: 'CASH_RECEIVED',
        expenses: '',
        ledgerHead: 'Cash Received',
        narration: 'Being the cash received from head office',
        invoiceNo: editingEntryId ? prev.invoiceNo : nextAutoInvoiceNo('CASH_RECEIVED', selectedMonth),
      }));
      return;
    }
    const map = {
      FUEL: {
        expenses: 'Operational Expenses',
        ledgerHead: 'Fuel',
        narration: 'Being the amount paid to STCBL towards the purchase of fuel',
      },
      WELFARE: {
        expenses: 'Staff Welfare Expenses',
        ledgerHead: 'Staff welfare',
        narration: 'Being the amount paid towards staff welfare',
      },
      SITE: {
        expenses: 'Operational Expenses',
        ledgerHead: 'Tools and equipment',
        narration: 'Being the amount paid towards purchase of site materials / tools',
      },
      UTILITY: {
        expenses: 'Utility Expenses',
        ledgerHead: 'Utility',
        narration: 'Being the amount paid towards utility / gas / electricity charges',
      },
    }[tpl];
    setCustomExpenseMode(false);
    setEntryForm((prev) => ({
      ...prev,
      entryType: 'PAYMENT',
      expenses: map.expenses,
      ledgerHead: map.ledgerHead,
      narration: map.narration,
      invoiceNo: editingEntryId ? prev.invoiceNo : nextAutoInvoiceNo('PAYMENT', selectedMonth),
    }));
  }

  function addRequisitionToExpenses(req: ImprestRequisition) {
    const firstItem = req.items[0];
    const targetMonth = req.reqDate ? req.reqDate.slice(0, 7) : selectedMonth;
    const summaryDesc = req.items
      .map((it) => `${it.itemName || it.ledgerHead || it.description}${it.qty ? ` (${it.qty} ${it.unit || 'Nos'})` : ''}`)
      .filter(Boolean)
      .join(', ');
    setEditingEntryId(null);
    setCustomExpenseMode(false);
    setEntryForm({
      entryType: 'PAYMENT',
      expenses: 'Administrative Expenses',
      ledgerHead: firstItem?.itemName || firstItem?.ledgerHead || 'Office supply',
      narration: `Being amount paid against ${req.reqNo} (${req.requestedBy}): ${summaryDesc || req.purpose}`,
      date: req.reqDate || today(),
      invoiceNo: req.reqNo,
      section: req.section || 'Office',
      amountReceived: '',
      payment: req.totalAmount > 0 ? String(req.totalAmount) : '',
      remarks: `Requisition ${req.reqNo}`,
      category: '',
      billUrl: '',
      billFileName: '',
    });
    setSelectedMonth(targetMonth);
    setActiveTab('statement');
    setShowEntryModal(true);
  }

  const filteredRequisitions = useMemo(() => {
    const q = reqSearch.trim().toLowerCase();
    return ledger.requisitions.filter((r) => {
      if (reqDeptFilter !== 'ALL' && (r.section || 'Office') !== reqDeptFilter) return false;
      if (reqDateFrom && r.reqDate < reqDateFrom) return false;
      if (reqDateTo && r.reqDate > reqDateTo) return false;
      if (!q) return true;
      const itemsText = r.items
        .map((it) => `${it.itemName ?? ''} ${it.description ?? ''} ${it.remarks ?? ''}`)
        .join(' ')
        .toLowerCase();
      return (
        r.reqNo.toLowerCase().includes(q) ||
        r.requestedBy.toLowerCase().includes(q) ||
        r.purpose.toLowerCase().includes(q) ||
        (r.section || '').toLowerCase().includes(q) ||
        itemsText.includes(q)
      );
    });
  }, [ledger.requisitions, reqSearch, reqDeptFilter, reqDateFrom, reqDateTo]);

  async function handleSaveEntry(e: React.FormEvent) {
    e.preventDefault();
    const action = editingEntryId ? 'EDIT_ENTRY' : 'ADD_ENTRY';
    const targetMonth = entryForm.date ? entryForm.date.slice(0, 7) : selectedMonth;
    const res = await postApi({
      action,
      id: editingEntryId,
      monthKey: targetMonth,
      entryType: entryForm.entryType,
      expenses: entryForm.expenses,
      ledgerHead: entryForm.ledgerHead,
      narration: entryForm.narration,
      date: entryForm.date,
      invoiceNo: entryForm.invoiceNo,
      section: entryForm.section,
      amountReceived: Number(entryForm.amountReceived || 0),
      payment: Number(entryForm.payment || 0),
      remarks: entryForm.remarks,
      category: entryForm.category,
      billUrl: entryForm.billUrl || undefined,
      billFileName: entryForm.billFileName || undefined,
    });
    if (res) {
      if (targetMonth !== selectedMonth) setSelectedMonth(targetMonth);
      setShowEntryModal(false);
      showMsg('ok', editingEntryId ? 'Entry updated.' : 'Entry added.');
    }
  }

  /** Photos are made small enough to keep and send, but still easy to read. */
  async function shrinkPhoto(file: File): Promise<File> {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      throw new Error('This photo could not be opened. Use a JPG or PNG photo, or a PDF.');
    }
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob) throw new Error('This photo could not be read.');
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'bill'}.jpg`, { type: 'image/jpeg' });
  }

  function stopLiveCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
    setCameraError('');
  }

  async function openLiveCamera() {
    if (typeof window === 'undefined' || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      // On non-HTTPS LAN IP, trigger the native device camera input directly without any warning popup
      const el = document.getElementById('native-camera-file-input') as HTMLInputElement | null;
      el?.click();
      return;
    }
    setCameraError('');
    setCameraOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      streamRef.current = stream;
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      stopLiveCamera();
      const el = document.getElementById('native-camera-file-input') as HTMLInputElement | null;
      el?.click();
    }
  }

  async function captureFromCamera() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92)
    );
    stopLiveCamera();
    if (blob) {
      const capturedFile = new File([blob], `camera_bill_${Date.now()}.jpg`, { type: 'image/jpeg' });
      await handleAttachBillInEntry(capturedFile);
    }
  }

  async function handleAttachBillInEntry(file: File | null | undefined) {
    if (!file) return;
    setUploadingBill(true);
    try {
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      const fd = new FormData();
      fd.append('file', isPdf ? file : await shrinkPhoto(file));
      const upRes = await fetch('/api/accounts/bill-upload', { method: 'POST', body: fd });
      const up = await upRes.json().catch(() => ({}));
      if (!upRes.ok) throw new Error(up.error || 'Bill upload failed.');

      if (billViewerEntry) {
        const attachRes = await postApi({ action: 'ATTACH_BILL', id: billViewerEntry.id, billUrl: up.billUrl, billFileName: up.billFileName });
        if (attachRes?.entry) {
          setBillViewerEntry(attachRes.entry);
          setViewerMode('original');
          showMsg('ok', 'Bill attached & saved to entry.');
        }
      } else {
        setEntryForm((prev) => ({ ...prev, billUrl: up.billUrl, billFileName: up.billFileName }));
        showMsg('ok', 'Bill attached. Fill details and save entry.');
      }
    } catch (err: any) {
      showMsg('err', err?.message || 'Could not upload bill.');
    } finally {
      setUploadingBill(false);
    }
  }

  async function handleDeleteEntry(id: string) {
    if (!confirm('Delete this imprest entry?')) return;
    const res = await postApi({ action: 'DELETE_ENTRY', id });
    if (res) showMsg('ok', 'Entry deleted.');
  }

  async function handleDeleteRequisition(r: ImprestRequisition) {
    if (!confirm(`Delete requisition ${r.reqNo}?`)) return;
    if (await postApi({ action: 'DELETE_REQUISITION', id: r.id })) showMsg('ok', 'Requisition deleted.');
  }

  async function handleSaveMeta(e: React.FormEvent) {
    e.preventDefault();
    const res = await postApi({
      action: 'SAVE_MONTH_META',
      ...metaForm,
      // Left as carried forward? Then keep following the months before it.
      openingBalance: metaForm.openingBalance === prevClosingBalance ? null : metaForm.openingBalance,
      monthKey: selectedMonth,
    });
    if (res) {
      setShowSettingsModal(false);
      showMsg('ok', 'Month settings & opening balance saved.');
    }
  }

  function getExportRows() {
    return monthRows.filter((r) => {
      if (exportOpts.entryType !== 'ALL' && r.entryType !== exportOpts.entryType) return false;
      if (exportOpts.expenseGroup !== 'ALL' && r.expenses !== exportOpts.expenseGroup) return false;
      if (exportOpts.dateFrom && r.date < exportOpts.dateFrom) return false;
      if (exportOpts.dateTo && r.date > exportOpts.dateTo) return false;
      return true;
    });
  }

  /** The balance just before the exported rows start. */
  function exportOpening() {
    return monthRows
      .filter((r) => exportOpts.dateFrom && r.date < exportOpts.dateFrom)
      .reduce((s, r) => s + r.amountReceived - r.payment, monthTotals.opening);
  }

  async function handleExportExcel(rowsToExport: typeof monthRows) {
    const wb = new ExcelJS.Workbook();
    const sheetTitle = formatMonthTitle(selectedMonth).replace(',', '');
    const ws = wb.addWorksheet(sheetTitle, {
      views: [{ state: 'frozen', ySplit: 10 }],
    });

    ws.columns = [
      { key: 'sl', width: 7 },
      { key: 'expenses', width: 28 },
      { key: 'ledgerHead', width: 24 },
      { key: 'narration', width: 54 },
      { key: 'date', width: 13 },
      { key: 'invoiceNo', width: 14 },
      { key: 'section', width: 14 },
      { key: 'amountReceived', width: 18 },
      { key: 'payment', width: 16 },
      { key: 'balance', width: 20 },
      { key: 'remarks', width: 18 },
      { key: 'category', width: 16 },
    ];

    const blackEdge = { style: 'thin' as const, color: { argb: 'FF000000' } };
    const thinBorder: Partial<ExcelJS.Borders> = {
      top: blackEdge,
      left: blackEdge,
      bottom: blackEdge,
      right: blackEdge,
    };
    const baseColor = { argb: 'FF000000' };

    const headerTitles = [
      'VAJRA INFRATECH PTE. LTD.',
      'Company Registration Number/UEN: A2601433Z',
      '(Incorporated under the Company Act 2025 of Gelephu Mindfulness City, Bhutan)',
      '',
      'IMPREST STATEMENT FORM',
      currentMeta.formCode,
      `Project Name: ${currentMeta.projectName}`,
      `Title: Accounts Statement for the month of ${formatMonthTitle(selectedMonth)}`,
    ];

    headerTitles.forEach((text, idx) => {
      const rNum = idx + 1;
      ws.mergeCells(`A${rNum}:L${rNum}`);
      const cell = ws.getCell(`A${rNum}`);
      cell.value = text;

      if (rNum === 7 || rNum === 8) {
        cell.alignment = { horizontal: 'left', vertical: 'middle' };
        cell.font = { name: 'Garamond', size: 12, bold: true, color: baseColor };
        const row = ws.getRow(rNum);
        for (let c = 1; c <= 12; c++) {
          row.getCell(c).border = {
            ...(rNum === 8 ? { top: blackEdge } : {}),
            bottom: blackEdge,
            ...(c === 1 ? { left: blackEdge } : {}),
            ...(c === 12 ? { right: blackEdge } : {}),
          };
        }
      } else {
        cell.alignment = {
          horizontal: 'center',
          vertical: 'middle',
          wrapText: rNum === 2 || rNum === 3,
        };
        cell.font = {
          name: 'Garamond',
          size: 12,
          bold: rNum === 1 || rNum === 4 || rNum === 5,
          color: baseColor,
        };
      }
      ws.getRow(rNum).height = rNum === 4 ? 10 : 20;
    });

    const cols = [
      'Sl.#',
      'Expenses',
      'Ledger Head',
      'Narration',
      'Date',
      'Invoice No.',
      'Section',
      'Amount Received (A)',
      'Payment (B)',
      'Balance Amount (C )',
      'Remarks',
      'Category',
    ];
    const headerRow = ws.getRow(9);
    headerRow.height = 26;
    cols.forEach((label, idx) => {
      const cell = headerRow.getCell(idx + 1);
      cell.value = label;
      cell.font = { name: 'Garamond', size: 12, bold: true, color: baseColor };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE6B8AF' },
      };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = thinBorder;
    });
    ws.autoFilter = 'A9:L9';

    const expTotalPay = rowsToExport.reduce((s, r) => s + Number(r.payment || 0), 0);

    const openRow = ws.getRow(10);
    openRow.height = 22;
    openRow.getCell(2).value = 'All Expenses';
    const lastDataRow = 10 + rowsToExport.length;
    openRow.getCell(3).value =
      rowsToExport.length > 0
        ? {
            formula: `"Total payments: "&TEXT(SUM(I11:I${lastDataRow}),"#,##0.00")`,
            result: `Total payments: ${expTotalPay.toLocaleString('en-IN', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}`,
          }
        : 'Total payments: 0.00';
    openRow.getCell(4).value = 'Opening Balance';
    openRow.getCell(10).value = Number(exportOpening());
    openRow.getCell(10).numFmt = '[$Nu.]#,##0.00';
    for (let c = 1; c <= 12; c++) {
      const cell = openRow.getCell(c);
      cell.font = {
        name: 'Garamond',
        size: 12,
        bold: c === 3 || c === 4 || c === 10,
        color: baseColor,
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFFFFFFF' },
      };
      cell.border = thinBorder;
      cell.alignment = { vertical: 'middle', wrapText: c === 3 };
    }

    let currentRow = 10;
    let running = Number(exportOpening());
    rowsToExport.forEach((r) => {
      currentRow += 1;
      running = running + Number(r.amountReceived || 0) - Number(r.payment || 0);
      const row = ws.getRow(currentRow);
      const isCash = r.entryType === 'CASH_RECEIVED';
      row.height = 22;
      row.getCell(1).value = r.slNo ?? null;
      row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(2).value = r.expenses || null;
      row.getCell(2).alignment = { vertical: 'middle', wrapText: true };
      row.getCell(3).value = r.ledgerHead || null;
      row.getCell(3).alignment = { vertical: 'middle', wrapText: true };
      row.getCell(4).value = r.narration || null;
      row.getCell(4).alignment = { vertical: 'middle', wrapText: true };
      row.getCell(5).value = r.date ? new Date(`${r.date}T00:00:00Z`) : null;
      row.getCell(5).numFmt = 'dd/mm/yyyy';
      row.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(6).value = r.invoiceNo || null;
      row.getCell(6).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(7).value = r.section || null;
      row.getCell(7).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(8).value = r.amountReceived > 0 ? Number(r.amountReceived) : null;
      row.getCell(8).numFmt = '[$Nu.]#,##0.00';
      row.getCell(9).value = r.payment > 0 ? Number(r.payment) : null;
      row.getCell(9).numFmt = '[$Nu.]#,##0.00';
      row.getCell(10).value = {
        formula: `J${currentRow - 1}+H${currentRow}-I${currentRow}`,
        result: Number(running),
      };
      row.getCell(10).numFmt = '[$Nu.]#,##0.00';
      row.getCell(11).value = r.remarks || null;
      row.getCell(12).value = r.category || null;

      for (let c = 1; c <= 12; c++) {
        const cell = row.getCell(c);
        cell.font = { name: 'Garamond', size: 12, bold: isCash, color: baseColor };
        cell.border = thinBorder;
        if (isCash && c >= 3 && c <= 10) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFE6B8AF' },
          };
        }
      }
    });

    if (exportOpts.includeSignatures) {
      const sigRowNum = currentRow + 2;
      const sigRow = ws.getRow(sigRowNum);
      sigRow.getCell(2).value = `Prepared by: ${currentMeta.preparedBy || '________________'}`;
      sigRow.getCell(4).value = `Verified by: ${currentMeta.verifiedBy || '________________'}`;
      sigRow.getCell(7).value = `Checked by: ${currentMeta.checkedBy || '________________'}`;
      sigRow.getCell(10).value = `Approved by: ${currentMeta.approvedBy || '________________'}`;
      sigRow.font = { name: 'Garamond', size: 12, bold: true, color: baseColor };
    }

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Imprest_Statement_${selectedMonth}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    showMsg('ok', `Excel exported (${rowsToExport.length} entries).`);
  }

  function handlePrintStatement(rowsToExport: typeof monthRows) {
    const win = window.open('', '_blank', 'width=1200,height=800');
    if (!win) {
      showMsg('err', 'Please allow popups to print / save PDF.');
      return;
    }
    const expTotalRec = rowsToExport.reduce((s, r) => s + Number(r.amountReceived || 0), 0);
    const expTotalPay = rowsToExport.reduce((s, r) => s + Number(r.payment || 0), 0);
    const expClosing = Number(exportOpening()) + expTotalRec - expTotalPay;
    let running = Number(exportOpening());
    const rowsHtml = rowsToExport
      .map((r) => {
        running = running + Number(r.amountReceived || 0) - Number(r.payment || 0);
        return `
      <tr class="${r.entryType === 'CASH_RECEIVED' ? 'cash-row' : ''}">
        <td class="tc">${r.slNo ?? ''}</td>
        <td>${escapeHtml(r.expenses)}</td>
        <td>${escapeHtml(r.ledgerHead)}</td>
        <td>${escapeHtml(r.narration)}</td>
        <td class="tc">${escapeHtml(formatDateDisplay(r.date))}</td>
        <td class="tc">${escapeHtml(r.invoiceNo)}</td>
        <td>${escapeHtml(r.section)}</td>
        <td class="tr">${r.amountReceived > 0 ? formatNu(r.amountReceived) : ''}</td>
        <td class="tr">${r.payment > 0 ? formatNu(r.payment) : ''}</td>
        <td class="tr fw">${formatNu(running)}</td>
        <td>${escapeHtml(r.remarks)}</td>
        <td>${escapeHtml(r.category)}</td>
      </tr>`;
      })
      .join('');

    win.document.write(`<!doctype html>
<html>
<head>
<title>Imprest Statement - ${escapeHtml(selectedMonth)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  body { font-family: Arial, sans-serif; color: #111827; font-size: 9.5px; margin: 0; }
  .hdr { text-align: center; margin-bottom: 8px; }
  .hdr h1 { margin: 0; font-size: 14px; letter-spacing: 0.5px; }
  .hdr .sub { font-size: 9px; color: #374151; margin: 1px 0; }
  .hdr h2 { margin: 6px 0 2px; font-size: 12px; text-decoration: underline; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { border: 1px solid #9ca3af; padding: 4px 5px; vertical-align: top; }
  th { background: #e6b8af; font-weight: bold; text-align: center; }
  .cash-row { background: #f7dfd9; font-weight: bold; }
  .open-row { background: #f8fafc; font-weight: bold; }
  .tc { text-align: center; }
  .tr { text-align: right; white-space: nowrap; }
  .fw { font-weight: bold; }
  .sigs { display: flex; justify-content: space-between; margin-top: 28px; font-weight: bold; font-size: 10px; }
  .sig-box { width: 22%; border-top: 1px solid #374151; padding-top: 4px; text-align: center; }
</style>
</head>
<body>
  <div class="hdr">
    <h1>VAJRA INFRATECH PTE. LTD.</h1>
    <div class="sub">Company Registration Number/UEN: A2601433Z</div>
    <div class="sub">(Incorporated under the Company Act 2025 of Gelephu Mindfulness City, Bhutan)</div>
    <h2>IMPREST STATEMENT FORM</h2>
    <div class="sub">${escapeHtml(currentMeta.formCode)}</div>
    <div class="sub"><strong>Project Name:</strong> ${escapeHtml(currentMeta.projectName)}</div>
    <div class="sub"><strong>Title:</strong> Accounts Statement for the month of ${escapeHtml(formatMonthTitle(selectedMonth))}</div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Sl.#</th><th>Expenses</th><th>Ledger Head</th><th>Narration</th><th>Date</th>
        <th>Invoice No.</th><th>Section</th><th>Amount Received (A)</th><th>Payment (B)</th>
        <th>Balance Amount (C )</th><th>Remarks</th><th>Category</th>
      </tr>
    </thead>
    <tbody>
      <tr class="open-row">
        <td></td><td>All Expenses</td><td>Total payments: ${formatNu(expTotalPay)}</td>
        <td>Opening Balance</td><td></td><td></td><td></td><td></td><td></td>
        <td class="tr">${formatNu(exportOpening())}</td><td></td><td></td>
      </tr>
      ${rowsHtml}
      <tr class="open-row">
        <td colspan="7" class="tr">Total / Closing Balance</td>
        <td class="tr">${formatNu(expTotalRec)}</td>
        <td class="tr">${formatNu(expTotalPay)}</td>
        <td class="tr">${formatNu(expClosing)}</td>
        <td colspan="2"></td>
      </tr>
    </tbody>
  </table>
  ${
    exportOpts.includeSignatures
      ? `<div class="sigs">
    <div class="sig-box">Prepared by: ${escapeHtml(currentMeta.preparedBy || '________________')}</div>
    <div class="sig-box">Verified by: ${escapeHtml(currentMeta.verifiedBy || '________________')}</div>
    <div class="sig-box">Checked by: ${escapeHtml(currentMeta.checkedBy || '________________')}</div>
    <div class="sig-box">Approved by: ${escapeHtml(currentMeta.approvedBy || '________________')}</div>
  </div>`
      : ''
  }
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
    win.document.close();
  }

  async function runUnifiedExport() {
    const rowsToExport = getExportRows();
    if (rowsToExport.length === 0) {
      showMsg('err', 'No entries match the selected export filters.');
      return;
    }
    setShowExportModal(false);
    if (exportOpts.format === 'excel') {
      await handleExportExcel(rowsToExport);
    } else {
      handlePrintStatement(rowsToExport);
    }
  }

  const reqTotal = useMemo(
    () => reqForm.items.reduce((s, it) => s + Number(it.estimatedAmount || 0), 0),
    [reqForm.items]
  );

  function resetReqForm() {
    setReqForm({
      id: '',
      reqNo: nextReqNo(ledger.requisitions.length),
      reqDate: today(),
      projectName: currentMeta.projectName,
      section: 'Office',
      requestedBy: me,
      designation: '',
      urgency: 'Normal',
      paymentMode: 'Cash Imprest',
      purpose: '',
      preparedBy: me,
      checkedBy: '',
      approvedBy: '',
      status: 'Submitted',
      items: [
        {
          id: `rit_${Date.now()}`,
          itemName: '',
          qty: 1,
          unit: 'Nos',
          rate: 0,
          expenses: 'Administrative Expenses',
          ledgerHead: 'Office supply',
          description: '',
          estimatedAmount: 0,
          remarks: '',
        },
      ],
    });
  }

  function loadRequisitionIntoForm(req: ImprestRequisition) {
    setReqForm({
      id: req.id,
      reqNo: req.reqNo,
      reqDate: req.reqDate,
      projectName: req.projectName,
      section: req.section,
      requestedBy: req.requestedBy,
      designation: req.designation,
      urgency: req.urgency,
      paymentMode: req.paymentMode,
      purpose: req.purpose,
      preparedBy: req.preparedBy,
      checkedBy: req.checkedBy,
      approvedBy: req.approvedBy,
      status: req.status,
      items: req.items.map((it) => ({ ...it })),
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showMsg('ok', `Loaded ${req.reqNo} into form.`);
  }

  async function handleSaveRequisition(e: React.FormEvent) {
    e.preventDefault();
    const res = await postApi({
      action: 'SAVE_REQUISITION',
      ...reqForm,
    });
    if (res?.requisition) {
      setReqForm((prev) => ({ ...prev, id: res.requisition.id, reqNo: res.requisition.reqNo }));
      showMsg('ok', `Requisition ${res.requisition.reqNo} saved.`);
    }
  }

  function handlePrintRequisition(source?: typeof reqForm | ImprestRequisition) {
    const target = source ?? reqForm;
    const win = window.open('', '_blank', 'width=900,height=1000');
    if (!win) {
      showMsg('err', 'Please allow popups to print / save PDF.');
      return;
    }
    const itemsHtml = target.items
      .map(
        (it, i) => `
      <tr>
        <td class="tc">${i + 1}</td>
        <td><strong>${escapeHtml(it.itemName || it.ledgerHead || '-')}</strong></td>
        <td>${escapeHtml(it.description || '-')}</td>
        <td class="tc">${it.qty ?? '-'}</td>
        <td class="tc">${escapeHtml(it.unit || 'Nos')}</td>
        <td>${escapeHtml(it.remarks)}</td>
      </tr>`
      )
      .join('');

    win.document.write(`<!doctype html>
<html>
<head>
<title>Office Material Requisition - ${escapeHtml(target.reqNo)}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  body { font-family: Arial, sans-serif; color: #111827; font-size: 11px; margin: 0; }
  .hdr { text-align: center; border-bottom: 2px solid #2e7d32; padding-bottom: 10px; margin-bottom: 14px; }
  .hdr h1 { margin: 0; font-size: 16px; color: #111827; }
  .hdr .sub { font-size: 10px; color: #4b5563; margin-top: 2px; }
  .hdr h2 { margin: 8px 0 0; font-size: 14px; color: #2e7d32; letter-spacing: 0.5px; }
  .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 18px; margin-bottom: 14px; background: #f9fafb; border: 1px solid #d1d5db; padding: 10px; border-radius: 4px; }
  .meta-row { display: flex; justify-content: space-between; border-bottom: 1px dotted #e5e7eb; padding-bottom: 3px; }
  .meta-lbl { font-weight: bold; color: #374151; }
  .purpose { border: 1px solid #d1d5db; padding: 8px 10px; margin-bottom: 14px; border-radius: 4px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
  th, td { border: 1px solid #9ca3af; padding: 6px 8px; }
  th { background: #e6b8af; font-weight: bold; text-align: center; }
  .tc { text-align: center; }
  .sigs { display: flex; justify-content: space-between; margin-top: 48px; }
  .sig-box { width: 28%; text-align: center; border-top: 1px solid #374151; padding-top: 6px; font-weight: bold; }
  .sig-name { font-weight: normal; color: #4b5563; font-size: 10px; margin-top: 2px; }
</style>
</head>
<body>
  <div class="hdr">
    <h1>VAJRA INFRATECH PTE. LTD.</h1>
    <div class="sub">Company Registration Number/UEN: A2601433Z</div>
    <div class="sub">(Incorporated under the Company Act 2025 of Gelephu Mindfulness City, Bhutan)</div>
    <h2>OFFICE MATERIAL REQUISITION FORM</h2>
  </div>
  <div class="meta-grid">
    <div class="meta-row"><span class="meta-lbl">Requisition No.:</span><span>${escapeHtml(target.reqNo)}</span></div>
    <div class="meta-row"><span class="meta-lbl">Date:</span><span>${escapeHtml(formatDateDisplay(target.reqDate))}</span></div>
    <div class="meta-row"><span class="meta-lbl">Project Name:</span><span>${escapeHtml(target.projectName)}</span></div>
    <div class="meta-row"><span class="meta-lbl">Section / Dept:</span><span>${escapeHtml(target.section || 'Office')}</span></div>
    <div class="meta-row"><span class="meta-lbl">Requested By:</span><span>${escapeHtml(target.requestedBy)}</span></div>
  </div>
  <div class="purpose">
    <strong>Purpose / Remarks:</strong><br/>
    ${escapeHtml(target.purpose || 'Office requirement')}
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:36px">Sl.#</th>
        <th>Item Name</th>
        <th>Specification / Details</th>
        <th style="width:60px">Qty</th>
        <th style="width:65px">Unit</th>
        <th>Remarks</th>
      </tr>
    </thead>
    <tbody>
      ${itemsHtml}
    </tbody>
  </table>
  <div class="sigs">
    <div class="sig-box">Requested By<div class="sig-name">${escapeHtml(target.preparedBy || target.requestedBy)}</div></div>
    <div class="sig-box">Checked By<div class="sig-name">${escapeHtml(target.checkedBy || '________________')}</div></div>
    <div class="sig-box">Approved By<div class="sig-name">${escapeHtml(target.approvedBy || '________________')}</div></div>
  </div>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
    win.document.close();
  }

  return (
    <div className="imprest-page">
      {/* Page Header matching Vajra BuildFlow */}
      <div className="card imprest-header">
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>Accounts &amp; Imprest Statement</h1>
          <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
            Monthly imprest ledger, cash receipts, expenses &amp; requisitions
          </p>
        </div>

        <div className="imprest-tabs">
          <button
            type="button"
            className={`btn ${activeTab === 'statement' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ padding: '10px 20px', fontSize: 14, fontWeight: 700, border: 'none' }}
            onClick={() => setActiveTab('statement')}
          >
            Imprest Statement
          </button>
          <button
            type="button"
            className={`btn ${activeTab === 'requisition' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ padding: '10px 20px', fontSize: 14, fontWeight: 700, border: 'none' }}
            onClick={() => setActiveTab('requisition')}
          >
            Requisition Form ({ledger.requisitions.length})
          </button>
        </div>
      </div>

      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: 20,
            right: 20,
            zIndex: 120,
            padding: '10px 16px',
            borderRadius: 'var(--radius-sm)',
            fontSize: 13.5,
            fontWeight: 600,
            color: '#fff',
            background: toast.type === 'ok' ? 'var(--color-dark-forest)' : 'var(--danger)',
            boxShadow: 'var(--shadow-pop)',
          }}
        >
          {toast.text}
        </div>
      )}

      {loading ? (
        <div className="card" style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>
          Loading Accounts &amp; Imprest ledger...
        </div>
      ) : loadError ? (
        <div className="card" style={{ padding: 28, textAlign: 'center' }}>
          <p style={{ marginTop: 0, color: 'var(--danger)' }}>{loadError}</p>
          <button type="button" className="btn btn-secondary" onClick={loadData}>
            Try again
          </button>
        </div>
      ) : activeTab === 'statement' ? (
        <>
          {/* KPI Strip */}
          <div className="imprest-kpi-grid">
            <div
              className="card"
              style={{
                padding: '14px 16px',
                background: 'linear-gradient(135deg, #f8fafc, #eef2f6)',
                borderColor: '#cbd5e1',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', textTransform: 'uppercase' }}>
                  Opening Balance
                </div>
                <button
                  type="button"
                  onClick={() => setShowSettingsModal(true)}
                  style={{
                    background: '#fff',
                    border: '1px solid #cbd5e1',
                    borderRadius: 6,
                    padding: '2px 8px',
                    fontSize: 11,
                    fontWeight: 700,
                    color: 'var(--color-primary-green)',
                    cursor: 'pointer',
                  }}
                >
                  Edit
                </button>
              </div>
              <div style={{ fontSize: 21, fontWeight: 800, color: '#0f172a', marginTop: 4 }}>
                {formatNu(displayTotals.opening)}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                {filterDateFrom ? `As of ${formatDateDisplay(filterDateFrom)}` : `${formatMonthTitle(selectedMonth)} · Start Balance`}
              </div>
            </div>

            <div className="card" style={{ padding: '14px 16px', borderColor: 'var(--green-100)' }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-dark-forest)' }}>
                Cash Received
              </div>
              <div style={{ fontSize: 21, fontWeight: 800, color: 'var(--color-primary-green)', marginTop: 4 }}>
                {formatNu(displayTotals.totalReceived)}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                {dateFilteredRows.filter((r) => r.entryType === 'CASH_RECEIVED').length} receipt(s)
              </div>
            </div>

            <div className="card" style={{ padding: '14px 16px', borderColor: '#f3d4cf' }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--danger)' }}>
                Total Payments
              </div>
              <div style={{ fontSize: 21, fontWeight: 800, color: 'var(--danger)', marginTop: 4 }}>
                {formatNu(displayTotals.totalPayment)}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                {dateFilteredRows.filter((r) => r.entryType === 'PAYMENT').length} voucher(s)
              </div>
            </div>

            <div
              className="card"
              style={{
                padding: '14px 16px',
                background: 'linear-gradient(135deg, var(--color-dark-forest), var(--color-primary-green))',
                color: '#fff',
                borderColor: 'var(--color-dark-forest)',
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 600, opacity: 0.9 }}>
                Closing Balance
              </div>
              <div style={{ fontSize: 21, fontWeight: 800, marginTop: 4 }}>
                {formatNu(displayTotals.closing)}
              </div>
              <div style={{ fontSize: 11.5, opacity: 0.85, marginTop: 2 }}>
                {filterDateFrom || filterDateTo ? 'Filtered range closing' : 'Carry forward to next month'}
              </div>
            </div>
          </div>

          {/* Action Bar below KPIs */}
          <div className="imprest-action-bar">
            <div style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 600 }}>
              Showing <strong>{filteredRows.length}</strong> of {monthRows.length} entries ·{' '}
              {formatMonthTitle(selectedMonth)}
            </div>
            <div className="imprest-action-btns">
              <button
                type="button"
                className="btn btn-primary"
                style={{ padding: '10px 20px', fontSize: 14, fontWeight: 700 }}
                onClick={() => openAddEntry('PAYMENT')}
              >
                + Add Entry
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{
                  padding: '10px 18px',
                  fontSize: 14,
                  fontWeight: 600,
                  borderColor: 'var(--color-primary-green)',
                  color: 'var(--color-dark-forest)',
                }}
                onClick={() => setShowExportModal(true)}
              >
                Export
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: '10px 18px', fontSize: 14, fontWeight: 600 }}
                onClick={() => setShowSettingsModal(true)}
              >
                Settings
              </button>
            </div>
          </div>

          {/* Main Imprest Ledger Card (List / Card View) */}
          <div className="card" style={{ padding: 0, overflow: 'visible' }}>
            <div
              style={{
                padding: '16px 18px',
                borderBottom: '1px solid var(--border)',
                background: 'var(--bg-subtle)',
                display: 'grid',
                gap: 12,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>
                    IMPREST STATEMENT — {formatMonthTitle(selectedMonth)}
                  </h3>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 2 }}>
                    {currentMeta.projectName} · {filteredRows.length} item(s)
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => setSortOrder((s) => (s === 'newest' ? 'oldest' : 'newest'))}
                    className="btn btn-secondary"
                    style={{ height: 38, padding: '0 12px', fontSize: 13, fontWeight: 600 }}
                    title="Switch between Newest First and Oldest First"
                  >
                    {sortOrder === 'newest' ? 'Latest First ↓' : 'Oldest First ↑'}
                  </button>
                  <MonthField value={selectedMonth} onChange={(v) => v && setSelectedMonth(v)} title="Switch Statement Month" />

                  <div
                    style={{
                      display: 'inline-flex',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 10,
                      overflow: 'hidden',
                      background: '#fff',
                      height: 38,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => updateViewMode('list')}
                      style={{
                        padding: '0 16px',
                        fontSize: 13.5,
                        fontWeight: 700,
                        border: 'none',
                        cursor: 'pointer',
                        background: viewMode === 'list' ? 'var(--color-primary-green)' : 'transparent',
                        color: viewMode === 'list' ? '#fff' : 'var(--text-main)',
                      }}
                    >
                      List
                    </button>
                    <button
                      type="button"
                      onClick={() => updateViewMode('card')}
                      style={{
                        padding: '0 16px',
                        fontSize: 13.5,
                        fontWeight: 700,
                        border: 'none',
                        borderLeft: '1px solid var(--border)',
                        cursor: 'pointer',
                        background: viewMode === 'card' ? 'var(--color-primary-green)' : 'transparent',
                        color: viewMode === 'card' ? '#fff' : 'var(--text-main)',
                      }}
                    >
                      Cards
                    </button>
                  </div>
                </div>
              </div>

              <div className="imprest-filter-grid">
                <input
                  type="text"
                  placeholder="Search narration, ledger head, invoice..."
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  style={{
                    height: 38,
                    padding: '0 12px',
                    borderRadius: 10,
                    border: '1px solid var(--border-strong)',
                    background: '#fff',
                    fontSize: 13.5,
                    width: '100%',
                  }}
                />
                <FilterDropdown
                  value={filterType}
                  onChange={(v) => setFilterType(v as any)}
                  options={[
                    { value: 'ALL', label: 'All Types' },
                    { value: 'PAYMENT', label: 'Payments Only', dotColor: '#b03434' },
                    { value: 'CASH_RECEIVED', label: 'Cash Received Only', dotColor: '#2e7d32' },
                  ]}
                />
                <FilterDropdown
                  value={filterExpense}
                  onChange={(v) => setFilterExpense(v)}
                  options={[
                    {
                      value: 'ALL',
                      label: `All Expense Groups (${expenseBreakdown.length})`,
                      rightText: formatNu(displayTotals.totalPayment),
                    },
                    ...expenseBreakdown.map(([grp, amt]) => ({
                      value: grp,
                      label: grp,
                      dotColor: getExpenseStyle(grp).text,
                      rightText: formatNu(amt),
                    })),
                  ]}
                />
                <DateRangeDropdown
                  dateFrom={filterDateFrom}
                  dateTo={filterDateTo}
                  selectedMonth={selectedMonth}
                  onChange={(from, to) => {
                    setFilterDateFrom(from);
                    setFilterDateTo(to);
                  }}
                />
                {(searchText || filterType !== 'ALL' || filterExpense !== 'ALL' || filterDateFrom || filterDateTo) ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchText('');
                      setFilterType('ALL');
                      setFilterExpense('ALL');
                      setFilterDateFrom('');
                      setFilterDateTo('');
                    }}
                    className="btn btn-secondary"
                    style={{ height: 38, padding: '0 14px', fontSize: 13, fontWeight: 600 }}
                  >
                    Clear
                  </button>
                ) : (
                  <div />
                )}
              </div>
            </div>

            {viewMode === 'list' ? (
              <div className="table-scroll" style={{ border: 'none', borderRadius: 0 }}>
                <table className="plan-table" style={{ width: '100%', fontSize: 13 }}>
                  <thead>
                    <tr>
                      <th style={{ background: '#f1f5f9', color: 'var(--text-main)', width: 105 }}># / Date</th>
                      <th style={{ background: '#f1f5f9', color: 'var(--text-main)', width: 210 }}>Group &amp; Ledger Head</th>
                      <th style={{ background: '#f1f5f9', color: 'var(--text-main)' }}>Particulars / Details</th>
                      <th style={{ background: '#f1f5f9', color: 'var(--color-dark-forest)', textAlign: 'right', width: 135 }}>Received</th>
                      <th style={{ background: '#f1f5f9', color: 'var(--danger)', textAlign: 'right', width: 135 }}>Payment</th>
                      <th style={{ background: '#f1f5f9', color: 'var(--text-main)', textAlign: 'right', width: 145 }}>Balance</th>
                      <th style={{ background: '#f1f5f9', color: 'var(--text-main)', textAlign: 'center', width: 130 }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          style={{ textAlign: 'center', padding: '34px 16px', color: 'var(--text-muted)' }}
                        >
                          No entries match your filter. Click <strong>+ Add Entry</strong> to add one.
                        </td>
                      </tr>
                    ) : (
                      pagedRows.map((r) => {
                        const isCash = r.entryType === 'CASH_RECEIVED';
                        const st = getExpenseStyle(r.expenses);
                        const metaParts = [
                          r.invoiceNo ? `Inv: ${r.invoiceNo}` : '',
                          r.section ? `Sec: ${r.section}` : '',
                          r.remarks,
                          r.category,
                        ].filter(Boolean);
                        return (
                          <tr
                            key={r.id}
                            style={
                              isCash
                                ? {
                                    background: '#e8f5e9',
                                    borderLeft: '5px solid #2e7d32',
                                  }
                                : {
                                    background: st.rowBg,
                                    borderLeft: `5px solid ${st.text}`,
                                  }
                            }
                          >
                            <td style={{ whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span
                                  style={{
                                    display: 'inline-block',
                                    padding: '2px 7px',
                                    borderRadius: 6,
                                    background: isCash ? 'var(--color-primary-green)' : '#f1f5f9',
                                    color: isCash ? '#fff' : '#334155',
                                    fontSize: 11,
                                    fontWeight: 800,
                                  }}
                                >
                                  {isCash ? 'IN' : `#${r.slNo ?? ''}`}
                                </span>
                              </div>
                              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                                {formatDateDisplay(r.date)}
                              </div>
                            </td>
                            <td>
                              {isCash ? (
                                <span
                                  style={{
                                    display: 'inline-block',
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    background: '#d9ecd9',
                                    color: '#1e4f22',
                                    fontSize: 11,
                                    fontWeight: 700,
                                  }}
                                >
                                  Cash Receipt
                                </span>
                              ) : r.expenses ? (
                                <span
                                  style={{
                                    display: 'inline-block',
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    background: st.bg,
                                    color: st.text,
                                    border: `1px solid ${st.border}`,
                                    fontSize: 11,
                                    fontWeight: 700,
                                  }}
                                >
                                  {r.expenses}
                                </span>
                              ) : null}
                              <div style={{ fontWeight: 700, marginTop: 4, color: 'var(--text-main)' }}>
                                {r.ledgerHead || '-'}
                              </div>
                            </td>
                            <td>
                              <div style={{ color: 'var(--text-main)', lineHeight: 1.45 }}>
                                {r.narration}
                              </div>
                              {metaParts.length > 0 && (
                                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                                  {metaParts.join(' · ')}
                                </div>
                              )}
                            </td>
                            <td
                              style={{
                                textAlign: 'right',
                                whiteSpace: 'nowrap',
                                color: 'var(--color-dark-forest)',
                                fontWeight: 700,
                              }}
                            >
                              {r.amountReceived > 0 ? `+ ${formatNu(r.amountReceived)}` : '-'}
                            </td>
                            <td
                              style={{
                                textAlign: 'right',
                                whiteSpace: 'nowrap',
                                color: 'var(--danger)',
                                fontWeight: 700,
                              }}
                            >
                              {r.payment > 0 ? `- ${formatNu(r.payment)}` : '-'}
                            </td>
                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <div style={{ fontWeight: 800, color: 'var(--text-main)' }}>
                                {formatNu(r.runningBalance)}
                              </div>
                              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                                Prev: {formatNu(r.prevBalance)}
                              </div>
                            </td>
                            <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                              <button
                                type="button"
                                onClick={() => {
                                  setViewerMode('original');
                                  setBillViewerEntry(r);
                                }}
                                title={r.billUrl ? 'View / Download bill' : 'Attach bill photo or PDF'}
                                style={{
                                  background: r.billUrl ? '#ecfdf5' : '#f8fafc',
                                  border: `1px solid ${r.billUrl ? '#86efac' : 'var(--border-strong)'}`,
                                  borderRadius: 6,
                                  padding: '2px 7px',
                                  color: r.billUrl ? '#15803d' : 'var(--text-muted)',
                                  fontWeight: 700,
                                  fontSize: 11.5,
                                  cursor: 'pointer',
                                  marginRight: 8,
                                }}
                              >
                                {r.billUrl ? 'View Bill' : '+ Bill'}
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditEntry(r)}
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  color: 'var(--color-primary-green)',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  marginRight: 8,
                                }}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => openCopyEntry(r)}
                                title="Repeat this entry with a new amount & invoice no."
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  color: '#2563eb',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  marginRight: 8,
                                }}
                              >
                                Repeat
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteEntry(r.id)}
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  color: 'var(--danger)',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                Del
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  <tfoot>
                    <tr style={{ background: 'var(--bg-subtle)', fontWeight: 800 }}>
                      <td colSpan={3} style={{ textAlign: 'right', padding: '10px 12px' }}>
                        Total / Closing Balance
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--color-dark-forest)' }}>
                        {formatNu(filteredRows.reduce((s, r) => s + Number(r.amountReceived || 0), 0))}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--danger)' }}>
                        {formatNu(filteredRows.reduce((s, r) => s + Number(r.payment || 0), 0))}
                      </td>
                      <td
                        style={{
                          textAlign: 'right',
                          whiteSpace: 'nowrap',
                          color: 'var(--color-dark-forest)',
                        }}
                      >
                        {formatNu(displayTotals.closing)}
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              /* CARD VIEW */
              <div style={{ padding: 16 }}>
                {pagedRows.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '32px 16px', color: 'var(--text-muted)' }}>
                    No entries match your filter. Click <strong>+ Add Entry</strong>.
                  </div>
                ) : (
                  <div className="imprest-cards-grid">
                    {pagedRows.map((r) => {
                      const isCash = r.entryType === 'CASH_RECEIVED';
                      const st = getExpenseStyle(r.expenses);
                      const footerMeta = [r.section, r.remarks, r.category].filter(Boolean).join(' · ');
                      return (
                        <div
                          key={r.id}
                          style={{
                            border: isCash
                              ? '1.5px solid #86efac'
                              : `1px solid ${st.border}`,
                            borderTop: isCash
                              ? '4px solid #15803d'
                              : `4px solid ${st.text}`,
                            background: isCash ? '#f0fdf4' : st.rowBg,
                            borderRadius: 12,
                            padding: 15,
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            gap: 10,
                            boxShadow: 'var(--shadow-xs)',
                          }}
                        >
                          <div style={{ display: 'grid', gap: 8 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span
                                  style={{
                                    padding: '2px 8px',
                                    borderRadius: 6,
                                    fontSize: 11,
                                    fontWeight: 800,
                                    background: isCash ? 'var(--color-primary-green)' : '#f1f5f9',
                                    color: isCash ? '#fff' : '#334155',
                                  }}
                                >
                                  {isCash ? 'CASH IN' : `#${r.slNo ?? '-'}`}
                                </span>
                                <span
                                  style={{
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    background: isCash ? '#d9ecd9' : st.bg,
                                    color: isCash ? '#1e4f22' : st.text,
                                    fontSize: 11,
                                    fontWeight: 700,
                                  }}
                                >
                                  {isCash ? 'Cash Receipt' : r.expenses || 'Expense'}
                                </span>
                              </div>
                              <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
                                {formatDateDisplay(r.date)}
                              </span>
                            </div>

                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                              <div style={{ fontWeight: 800, fontSize: 14.5, color: 'var(--text-main)' }}>
                                {r.ledgerHead || '-'}
                              </div>
                              {r.invoiceNo && (
                                <span style={{ fontSize: 11.5, color: 'var(--text-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                                  Inv: {r.invoiceNo}
                                </span>
                              )}
                            </div>

                            <div
                              style={{
                                fontSize: 12.5,
                                color: 'var(--text-main)',
                                lineHeight: 1.45,
                                background: 'var(--bg-subtle)',
                                padding: '8px 10px',
                                borderRadius: 8,
                                border: '1px solid var(--border)',
                              }}
                            >
                              {r.narration}
                            </div>
                          </div>

                          <div style={{ display: 'grid', gap: 10 }}>
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: '1fr 1fr 1fr',
                                gap: 6,
                              }}
                            >
                              <div
                                style={{
                                  background: '#f1f5f9',
                                  border: '1px solid #cbd5e1',
                                  borderRadius: 8,
                                  padding: '7px 8px',
                                }}
                              >
                                <div style={{ fontSize: 10.5, color: '#475569', fontWeight: 700 }}>
                                  Before
                                </div>
                                <div style={{ fontWeight: 700, fontSize: 12.5, color: '#0f172a', marginTop: 2 }}>
                                  {formatNu(r.prevBalance)}
                                </div>
                              </div>
                              <div
                                style={{
                                  background: isCash ? '#dcfce7' : '#fee2e2',
                                  border: `1px solid ${isCash ? '#86efac' : '#fca5a5'}`,
                                  borderRadius: 8,
                                  padding: '7px 8px',
                                }}
                              >
                                <div style={{ fontSize: 10.5, color: isCash ? '#166534' : '#991b1b', fontWeight: 700 }}>
                                  {isCash ? 'Received' : 'Paid'}
                                </div>
                                <div
                                  style={{
                                    fontWeight: 800,
                                    fontSize: 12.5,
                                    color: isCash ? '#15803d' : '#b91c1c',
                                    marginTop: 2,
                                  }}
                                >
                                  {isCash ? `+ ${formatNu(r.amountReceived)}` : `- ${formatNu(r.payment)}`}
                                </div>
                              </div>
                              <div
                                style={{
                                  background: '#eff6ff',
                                  border: '1px solid #93c5fd',
                                  borderRadius: 8,
                                  padding: '7px 8px',
                                }}
                              >
                                <div style={{ fontSize: 10.5, color: '#1e40af', fontWeight: 700 }}>
                                  Balance Left
                                </div>
                                <div style={{ fontWeight: 800, fontSize: 12.5, color: '#1e3a8a', marginTop: 2 }}>
                                  {formatNu(r.runningBalance)}
                                </div>
                              </div>
                            </div>

                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                paddingTop: 8,
                                borderTop: '1px solid var(--border)',
                                fontSize: 12,
                              }}
                            >
                              <span
                                style={{
                                  color: 'var(--text-muted)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  maxWidth: '50%',
                                }}
                              >
                                {footerMeta || 'No remarks'}
                              </span>
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setViewerMode('original');
                                    setBillViewerEntry(r);
                                  }}
                                  className="btn btn-secondary"
                                  style={{
                                    padding: '4px 10px',
                                    fontSize: 11.5,
                                    background: r.billUrl ? '#ecfdf5' : '#f8fafc',
                                    borderColor: r.billUrl ? '#86efac' : 'var(--border-strong)',
                                    color: r.billUrl ? '#15803d' : 'var(--text-muted)',
                                  }}
                                >
                                  {r.billUrl ? 'View Bill' : '+ Bill'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditEntry(r)}
                                  className="btn btn-secondary"
                                  style={{ padding: '4px 10px', fontSize: 11.5 }}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openCopyEntry(r)}
                                  title="Repeat this entry with a new amount & invoice no."
                                  className="btn btn-secondary"
                                  style={{ padding: '4px 10px', fontSize: 11.5, color: '#2563eb' }}
                                >
                                  Repeat
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteEntry(r.id)}
                                  className="btn btn-secondary"
                                  style={{ padding: '4px 10px', fontSize: 11.5, color: 'var(--danger)' }}
                                >
                                  Del
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Pagination Footer */}
            {filteredRows.length > 0 && (
              <div
                style={{
                  padding: '12px 18px',
                  borderTop: '1px solid var(--border)',
                  background: 'var(--bg-subtle)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  fontSize: 13,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-muted)' }}>
                  <span>Rows per page:</span>
                  <select
                    value={pageSize}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                    style={{
                      height: 32,
                      padding: '0 8px',
                      borderRadius: 8,
                      border: '1px solid var(--border-strong)',
                      background: '#fff',
                      fontSize: 12.5,
                      fontWeight: 600,
                    }}
                  >
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                    <option value={0}>All ({filteredRows.length})</option>
                  </select>
                </div>

                {pageSize > 0 && totalPages > 1 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={currentPage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      style={{ padding: '5px 12px', fontSize: 12.5 }}
                    >
                      Prev
                    </button>
                    <span style={{ fontWeight: 600 }}>
                      Page {Math.min(currentPage, totalPages)} of {totalPages}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={currentPage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      style={{ padding: '5px 12px', fontSize: 12.5 }}
                    >
                      Next
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      ) : (
        /* TAB 2: REQUISITION FORM */
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="card">
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                paddingBottom: 14,
                borderBottom: '1px solid var(--border)',
              }}
            >
              <div>
                <h2 style={{ margin: 0, fontSize: 17 }}>Office Material Requisition Form</h2>
                <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--text-muted)' }}>
                  List what the office needs, save it, then print it or send it as a PDF.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={resetReqForm}>
                  + New Form
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ background: '#1d261f', color: '#fff', borderColor: '#1d261f' }}
                  onClick={() => handlePrintRequisition()}
                >
                  Print / Save PDF
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveRequisition} style={{ marginTop: 14, display: 'grid', gap: 12 }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                  gap: 12,
                }}
              >
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Requisition No.</label>
                  <input
                    type="text"
                    required
                    value={reqForm.reqNo}
                    onChange={(e) => setReqForm({ ...reqForm, reqNo: e.target.value })}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Date</label>
                  <DateField value={reqForm.reqDate} onChange={(v) => v && setReqForm({ ...reqForm, reqDate: v })} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Section / Department</label>
                  <select
                    value={reqForm.section || 'Office'}
                    onChange={(e) => setReqForm({ ...reqForm, section: e.target.value })}
                  >
                    {DEPARTMENT_OPTIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 12,
                }}
              >
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Project Name</label>
                  <input
                    type="text"
                    value={reqForm.projectName}
                    onChange={(e) => setReqForm({ ...reqForm, projectName: e.target.value })}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Requested By *</label>
                  <input
                    type="text"
                    required
                    value={reqForm.requestedBy}
                    onChange={(e) => setReqForm({ ...reqForm, requestedBy: e.target.value })}
                  />
                </div>
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <label>Purpose / Justification</label>
                <textarea
                  rows={2}
                  placeholder="Reason for cash / imprest requisition..."
                  value={reqForm.purpose}
                  onChange={(e) => setReqForm({ ...reqForm, purpose: e.target.value })}
                />
              </div>

              {/* Line Items */}
              <div
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-sm)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    background: 'var(--bg-subtle)',
                    padding: '8px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  <strong style={{ fontSize: 13 }}>Items Required</strong>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={() =>
                      setReqForm((prev) => ({
                        ...prev,
                        items: [
                          ...prev.items,
                          {
                            id: `rit_${Date.now()}_${prev.items.length}`,
                            itemName: '',
                            qty: 1,
                            unit: 'Nos',
                            rate: 0,
                            expenses: 'Administrative Expenses',
                            ledgerHead: 'Office supply',
                            description: '',
                            estimatedAmount: 0,
                            remarks: '',
                          },
                        ],
                      }))
                    }
                  >
                    + Add Item
                  </button>
                </div>

                <div className="table-scroll" style={{ border: 'none', borderRadius: 0 }}>
                  <table className="plan-table" style={{ width: '100%', fontSize: 13.5 }}>
                    <thead>
                      <tr>
                        <th style={{ textAlign: 'center', width: 38 }}>#</th>
                        <th style={{ minWidth: 230 }}>Item Name *</th>
                        <th style={{ minWidth: 260 }}>Specification / Details</th>
                        <th style={{ textAlign: 'center', width: 90 }}>Qty *</th>
                        <th style={{ textAlign: 'center', width: 105 }}>Unit</th>
                        <th style={{ minWidth: 180 }}>Remarks</th>
                        <th style={{ width: 36 }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {reqForm.items.map((it, idx) => (
                        <tr key={it.id}>
                          <td style={{ textAlign: 'center', fontWeight: 700 }}>{idx + 1}</td>
                          <td>
                            <input
                              type="text"
                              placeholder="e.g. A4 Paper, Pen, Toner"
                              value={it.itemName ?? ''}
                              onChange={(e) => {
                                const items = [...reqForm.items];
                                items[idx] = { ...items[idx], itemName: e.target.value };
                                setReqForm({ ...reqForm, items });
                              }}
                              style={{ width: '100%', height: 36, padding: '0 10px', fontSize: 13.5, border: '1px solid var(--border-strong)', borderRadius: 8 }}
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              placeholder="Brand / Size / Details..."
                              value={it.description}
                              onChange={(e) => {
                                const items = [...reqForm.items];
                                items[idx] = { ...items[idx], description: e.target.value };
                                setReqForm({ ...reqForm, items });
                              }}
                              style={{ width: '100%', height: 36, padding: '0 10px', fontSize: 13.5, border: '1px solid var(--border-strong)', borderRadius: 8 }}
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={it.qty ?? ''}
                              onChange={(e) => {
                                const qty = Number(e.target.value || 0);
                                const items = [...reqForm.items];
                                items[idx] = {
                                  ...items[idx],
                                  qty,
                                };
                                setReqForm({ ...reqForm, items });
                              }}
                              style={{ width: '100%', height: 36, padding: '0 8px', fontSize: 13.5, textAlign: 'center', border: '1px solid var(--border-strong)', borderRadius: 8 }}
                            />
                          </td>
                          <td>
                            <select
                              value={it.unit || 'Nos'}
                              onChange={(e) => {
                                const items = [...reqForm.items];
                                items[idx] = { ...items[idx], unit: e.target.value };
                                setReqForm({ ...reqForm, items });
                              }}
                              style={{ width: '100%', height: 36, padding: '0 8px', fontSize: 13.5, border: '1px solid var(--border-strong)', borderRadius: 8, background: '#fff' }}
                            >
                              {UNIT_OPTIONS.map((u) => (
                                <option key={u} value={u}>
                                  {u}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <input
                              type="text"
                              placeholder="Optional note..."
                              value={it.remarks}
                              onChange={(e) => {
                                const items = [...reqForm.items];
                                items[idx] = { ...items[idx], remarks: e.target.value };
                                setReqForm({ ...reqForm, items });
                              }}
                              style={{ width: '100%', height: 36, padding: '0 10px', fontSize: 13.5, border: '1px solid var(--border-strong)', borderRadius: 8 }}
                            />
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            {reqForm.items.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setReqForm({
                                    ...reqForm,
                                    items: reqForm.items.filter((_, i) => i !== idx),
                                  })
                                }
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  color: 'var(--danger)',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                x
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div
                  style={{
                    background: 'var(--bg-subtle)',
                    padding: '9px 12px',
                    borderTop: '1px solid var(--border)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontWeight: 700,
                    fontSize: 13,
                    color: 'var(--text-muted)',
                  }}
                >
                  <span>Total Items Requested</span>
                  <span style={{ color: 'var(--color-dark-forest)' }}>{reqForm.items.length} item(s)</span>
                </div>
              </div>

              <datalist id="req-expense-groups">
                {DEFAULT_EXPENSE_GROUPS.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                  gap: 12,
                }}
              >
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Prepared By</label>
                  <input
                    type="text"
                    value={reqForm.preparedBy}
                    onChange={(e) => setReqForm({ ...reqForm, preparedBy: e.target.value })}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Checked By</label>
                  <input
                    type="text"
                    value={reqForm.checkedBy}
                    onChange={(e) => setReqForm({ ...reqForm, checkedBy: e.target.value })}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Approved By</label>
                  <input
                    type="text"
                    value={reqForm.approvedBy}
                    onChange={(e) => setReqForm({ ...reqForm, approvedBy: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 6 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => handlePrintRequisition()}
                >
                  Print / Save PDF
                </button>
                <button type="submit" disabled={saving} className="btn btn-primary">
                  {saving ? 'Saving...' : reqForm.id ? 'Update Requisition' : 'Save Requisition'}
                </button>
              </div>
            </form>
          </div>

          {/* Saved Requisitions List with Search & Filters */}
          <div className="card" style={{ overflow: 'visible' }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                paddingBottom: 12,
                borderBottom: '1px solid var(--border)',
              }}
            >
              <h3 style={{ margin: 0 }}>
                Saved Requisitions ({filteredRequisitions.length} of {ledger.requisitions.length})
              </h3>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 8,
                  alignItems: 'center',
                }}
              >
                <input
                  type="text"
                  placeholder="Search req no., item, purpose..."
                  value={reqSearch}
                  onChange={(e) => setReqSearch(e.target.value)}
                  style={{
                    height: 38,
                    padding: '0 12px',
                    borderRadius: 10,
                    border: '1px solid var(--border-strong)',
                    background: '#fff',
                    fontSize: 13,
                    width: 220,
                  }}
                />
                <FilterDropdown
                  width="190px"
                  value={reqDeptFilter}
                  onChange={(v) => setReqDeptFilter(v)}
                  options={[
                    { value: 'ALL', label: 'All Departments' },
                    ...DEPARTMENT_OPTIONS.map((d) => ({ value: d, label: d })),
                  ]}
                />
                <DateRangeDropdown
                  dateFrom={reqDateFrom}
                  dateTo={reqDateTo}
                  selectedMonth={selectedMonth}
                  onChange={(from, to) => {
                    setReqDateFrom(from);
                    setReqDateTo(to);
                  }}
                />
                {(reqSearch || reqDeptFilter !== 'ALL' || reqDateFrom || reqDateTo) && (
                  <button
                    type="button"
                    onClick={() => {
                      setReqSearch('');
                      setReqDeptFilter('ALL');
                      setReqDateFrom('');
                      setReqDateTo('');
                    }}
                    className="btn btn-secondary"
                    style={{ height: 38, padding: '0 12px', fontSize: 12.5 }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 12, marginTop: 14 }}>
              {filteredRequisitions.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--text-muted)', textAlign: 'center', padding: '20px 0', gridColumn: '1 / -1' }}>
                  No saved requisitions match your filter.
                </p>
              ) : (
                filteredRequisitions.map((r) => (
                  <div
                    key={r.id}
                    style={{
                      border: reqForm.id === r.id ? '1.5px solid var(--color-primary-green)' : '1px solid var(--border)',
                      background: reqForm.id === r.id ? 'var(--green-50)' : 'var(--bg-subtle)',
                      borderRadius: 10,
                      padding: 13,
                      fontSize: 12.5,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 13.5 }}>
                        <span>{r.reqNo}</span>
                        <span style={{ color: 'var(--color-dark-forest)' }}>{r.items.length} item(s)</span>
                      </div>
                      <div style={{ color: 'var(--text-muted)', marginTop: 3 }}>
                        {formatDateDisplay(r.reqDate)} · {r.section || 'Office'} · {r.requestedBy}
                      </div>
                      <div style={{ color: 'var(--text-main)', marginTop: 5, fontWeight: 500 }}>
                        {r.items
                          .slice(0, 3)
                          .map((it) => `${it.itemName || it.description || 'Item'} (${it.qty ?? 1} ${it.unit || 'Nos'})`)
                          .join(', ')}
                        {r.items.length > 3 ? ` +${r.items.length - 3} more` : ''}
                      </div>
                      {r.purpose && (
                        <div style={{ color: 'var(--text-muted)', marginTop: 4 }}>{r.purpose}</div>
                      )}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 8,
                        marginTop: 4,
                        paddingTop: 8,
                        borderTop: '1px solid var(--border)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => loadRequisitionIntoForm(r)}
                        className="btn btn-secondary"
                        style={{ padding: '4px 10px', fontSize: 11.5, color: 'var(--color-primary-green)' }}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePrintRequisition(r)}
                        className="btn btn-secondary"
                        style={{ padding: '4px 10px', fontSize: 11.5 }}
                      >
                        Print / PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => addRequisitionToExpenses(r)}
                        className="btn btn-secondary"
                        style={{ padding: '4px 10px', fontSize: 11.5, color: '#2563eb' }}
                      >
                        Add to Expenses
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteRequisition(r)}
                        className="btn btn-danger"
                        style={{ padding: '4px 10px', fontSize: 11.5 }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Entry Modal */}
      {showEntryModal && (
        <div style={modalBackdropStyle}>
          <div style={modalBoxStyle}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingBottom: 12,
                borderBottom: '1px solid var(--border)',
              }}
            >
              <h3 style={{ margin: 0 }}>
                {editingEntryId ? 'Edit Imprest Entry' : 'Add Imprest Entry'}
              </h3>
              <button
                type="button"
                onClick={() => setShowEntryModal(false)}
                className="btn btn-secondary"
                style={{ padding: '4px 10px' }}
              >
                Close
              </button>
            </div>

            <form onSubmit={handleSaveEntry} className="" style={{ marginTop: 14, display: 'grid', gap: 12 }}>
              {!editingEntryId && (
                <div>
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 6 }}>
                    Quick Templates (1-Click Fill):
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {[
                      { key: 'FUEL', label: 'Fuel' },
                      { key: 'WELFARE', label: 'Staff Welfare' },
                      { key: 'SITE', label: 'Site / Tools' },
                      { key: 'UTILITY', label: 'Utility / Gas' },
                      { key: 'CASH', label: 'Cash from HO' },
                    ].map((t) => (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => applyQuickTemplate(t.key as any)}
                        className="btn btn-secondary"
                        style={{ padding: '4px 10px', fontSize: 12, borderRadius: 999 }}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  onClick={() =>
                    setEntryForm({
                      ...entryForm,
                      entryType: 'PAYMENT',
                      invoiceNo:
                        editingEntryId || !entryForm.invoiceNo.startsWith('VIPL')
                          ? entryForm.invoiceNo
                          : nextAutoInvoiceNo('PAYMENT', selectedMonth),
                    })
                  }
                  className={`btn ${entryForm.entryType === 'PAYMENT' ? 'btn-primary' : 'btn-secondary'}`}
                >
                  Expense / Payment
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setEntryForm({
                      ...entryForm,
                      entryType: 'CASH_RECEIVED',
                      ledgerHead: entryForm.ledgerHead || 'Cash Received',
                      invoiceNo:
                        editingEntryId || entryForm.invoiceNo.startsWith('VIPL')
                          ? entryForm.invoiceNo
                          : nextAutoInvoiceNo('CASH_RECEIVED', selectedMonth),
                    })
                  }
                  className={`btn ${entryForm.entryType === 'CASH_RECEIVED' ? 'btn-gold' : 'btn-secondary'}`}
                >
                  Cash Received
                </button>
              </div>

              <div className="imprest-entry-row">
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Date *</label>
                  <DateField value={entryForm.date} onChange={(v) => v && setEntryForm({ ...entryForm, date: v })} />
                </div>
                {entryForm.entryType === 'CASH_RECEIVED' ? (
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Amount Received (Nu.) *</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={entryForm.amountReceived}
                      onChange={(e) =>
                        setEntryForm({ ...entryForm, amountReceived: e.target.value })
                      }
                    />
                  </div>
                ) : (
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Payment Amount (Nu.) *</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={entryForm.payment}
                      onChange={(e) => setEntryForm({ ...entryForm, payment: e.target.value })}
                    />
                  </div>
                )}
              </div>

              <div
                className={entryForm.entryType === 'PAYMENT' ? 'imprest-entry-row' : undefined}
                style={entryForm.entryType === 'PAYMENT' ? undefined : { display: 'grid', gridTemplateColumns: '1fr', gap: 12 }}
              >
                {entryForm.entryType === 'PAYMENT' && (
                  <div className="field" style={{ marginBottom: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <label>Expenses Group</label>
                      <button
                        type="button"
                        onClick={() => {
                          if (!customExpenseMode) {
                            setCustomExpenseMode(true);
                            setEntryForm({ ...entryForm, expenses: '' });
                          } else {
                            setCustomExpenseMode(false);
                            setEntryForm({
                              ...entryForm,
                              expenses: expenseOptions[0] ?? 'Operational Expenses',
                            });
                          }
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: 'var(--color-primary-green)',
                          fontWeight: 700,
                          fontSize: 11.5,
                          cursor: 'pointer',
                        }}
                      >
                        {customExpenseMode ? 'Choose Existing' : '+ New Group'}
                      </button>
                    </div>
                    {customExpenseMode ? (
                      <input
                        type="text"
                        required
                        placeholder="Type new expense group name..."
                        value={entryForm.expenses}
                        onChange={(e) => setEntryForm({ ...entryForm, expenses: e.target.value })}
                      />
                    ) : (
                      <select
                        value={entryForm.expenses}
                        onChange={(e) => {
                          if (e.target.value === '__NEW__') {
                            setCustomExpenseMode(true);
                            setEntryForm({ ...entryForm, expenses: '' });
                          } else {
                            setEntryForm({ ...entryForm, expenses: e.target.value });
                          }
                        }}
                      >
                        {expenseOptions.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                        <option value="__NEW__">+ Add New Expense Group...</option>
                      </select>
                    )}
                  </div>
                )}
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Ledger Head *</label>
                  <input
                    type="text"
                    required
                    list="ledger-head-suggestions"
                    placeholder="e.g. Fuel (vehicle no.), Staff welfare, Cash Received"
                    value={entryForm.ledgerHead}
                    onChange={(e) => setEntryForm({ ...entryForm, ledgerHead: e.target.value })}
                  />
                  <datalist id="ledger-head-suggestions">
                    {ledgerHeadSuggestions.map((h) => (
                      <option key={h} value={h} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <label>Narration *</label>
                <textarea
                  rows={2}
                  required
                  placeholder="Being the amount paid to..."
                  value={entryForm.narration}
                  onChange={(e) => setEntryForm({ ...entryForm, narration: e.target.value })}
                />
              </div>

              <div className="imprest-entry-row-3">
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Invoice No.</label>
                  <input
                    type="text"
                    value={entryForm.invoiceNo}
                    onChange={(e) => setEntryForm({ ...entryForm, invoiceNo: e.target.value })}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                    <label style={{ marginBottom: 0 }}>Section</label>
                    <button
                      type="button"
                      onClick={() => {
                        if (!customSectionMode) {
                          setCustomSectionMode(true);
                          setEntryForm({ ...entryForm, section: '' });
                        } else {
                          setCustomSectionMode(false);
                          setEntryForm({ ...entryForm, section: sectionSuggestions[0] || defaults.section });
                        }
                      }}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--color-primary-green)',
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer',
                        padding: 0,
                      }}
                    >
                      {customSectionMode ? 'Choose Existing' : '+ New Section'}
                    </button>
                  </div>
                  {customSectionMode ? (
                    <input
                      type="text"
                      placeholder="Type new section name..."
                      value={entryForm.section}
                      onChange={(e) => setEntryForm({ ...entryForm, section: e.target.value })}
                    />
                  ) : (
                    <select
                      value={entryForm.section}
                      onChange={(e) => setEntryForm({ ...entryForm, section: e.target.value })}
                    >
                      {Array.from(new Set([...sectionSuggestions, entryForm.section].filter(Boolean))).map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Remarks</label>
                  <input
                    type="text"
                    value={entryForm.remarks}
                    onChange={(e) => setEntryForm({ ...entryForm, remarks: e.target.value })}
                  />
                </div>
              </div>

              <div
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '10px 12px',
                  display: 'grid',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-main)' }}>
                    Attach Bill Photo / PDF (Optional)
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {canLiveCam ? (
                      <button
                        type="button"
                        disabled={uploadingBill}
                        onClick={openLiveCamera}
                        className="btn btn-secondary"
                        style={{
                          padding: '6px 12px',
                          fontSize: 12.5,
                          fontWeight: 700,
                          background: '#ecfdf5',
                          borderColor: '#10b981',
                          color: '#065f46',
                        }}
                      >
                        {uploadingBill ? 'Uploading...' : 'Camera'}
                      </button>
                    ) : (
                      <label
                        htmlFor="native-camera-file-input"
                        className="btn btn-secondary"
                        style={{
                          padding: '6px 12px',
                          fontSize: 12.5,
                          fontWeight: 700,
                          background: '#ecfdf5',
                          borderColor: '#10b981',
                          color: '#065f46',
                          cursor: uploadingBill ? 'not-allowed' : 'pointer',
                        }}
                      >
                        {uploadingBill ? 'Uploading...' : 'Camera'}
                      </label>
                    )}
                    <label
                      className="btn btn-secondary"
                      style={{
                        position: 'relative',
                        overflow: 'hidden',
                        padding: '6px 12px',
                        fontSize: 12.5,
                        fontWeight: 600,
                        cursor: uploadingBill ? 'not-allowed' : 'pointer',
                      }}
                    >
                      {uploadingBill ? 'Uploading...' : 'Choose File'}
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        disabled={uploadingBill}
                        style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          handleAttachBillInEntry(f);
                        }}
                      />
                    </label>
                  </div>
                </div>

                {entryForm.billUrl && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      background: '#fff',
                      border: '1px solid var(--border)',
                      borderRadius: 8,
                      padding: '6px 10px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      {!entryForm.billUrl.toLowerCase().endsWith('.pdf') && (
                        <img
                          src={entryForm.billUrl}
                          alt="Attached bill"
                          style={{ width: 38, height: 38, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border)' }}
                        />
                      )}
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: 'var(--color-dark-forest)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {entryForm.billFileName || 'Bill attached'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                      <a
                        href={entryForm.billUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-secondary"
                        style={{ padding: '4px 10px', fontSize: 11.5, textDecoration: 'none' }}
                      >
                        View
                      </a>
                      <button
                        type="button"
                        onClick={() =>
                          setEntryForm((prev) => ({
                            ...prev,
                            billUrl: '',
                            billFileName: '',
                          }))
                        }
                        className="btn btn-secondary"
                        style={{ padding: '4px 10px', fontSize: 11.5, color: 'var(--danger)' }}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {(() => {
                const delta =
                  entryForm.entryType === 'CASH_RECEIVED'
                    ? Number(entryForm.amountReceived || 0)
                    : -Number(entryForm.payment || 0);
                const projected = monthTotals.closing + delta;
                return (
                  <div
                    style={{
                      background: projected < 0 ? 'var(--danger-bg)' : 'var(--green-50)',
                      border: `1px solid ${projected < 0 ? '#f3d4cf' : 'var(--green-100)'}`,
                      borderRadius: 'var(--radius-sm)',
                      padding: '8px 12px',
                      fontSize: 12.5,
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      gap: 6,
                      color: projected < 0 ? 'var(--danger)' : 'var(--color-dark-forest)',
                      fontWeight: 600,
                    }}
                  >
                    <span>Current Balance: {formatNu(monthTotals.closing)}</span>
                    <span>After this entry: {formatNu(projected)}</span>
                  </div>
                );
              })()}

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: 10,
                  paddingTop: 10,
                  borderTop: '1px solid var(--border)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setShowEntryModal(false)}
                  className="btn btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="btn btn-primary">
                  {saving ? 'Saving...' : editingEntryId ? 'Save Changes' : 'Add Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Month Settings Modal */}
      {showSettingsModal && (
        <div style={modalBackdropStyle}>
          <div style={{ ...modalBoxStyle, maxWidth: 520 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingBottom: 12,
                borderBottom: '1px solid var(--border)',
              }}
            >
              <h3 style={{ margin: 0 }}>Statement Settings — {formatMonthTitle(selectedMonth)}</h3>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="btn btn-secondary"
                style={{ padding: '4px 10px' }}
              >
                Close
              </button>
            </div>

            <form onSubmit={handleSaveMeta} style={{ marginTop: 14, display: 'grid', gap: 12 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Statement Month</label>
                <MonthField value={selectedMonth} onChange={(v) => v && setSelectedMonth(v)} />
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label>Opening Balance (Nu.)</label>
                  {prevClosingBalance !== null && (
                    <button
                      type="button"
                      onClick={() =>
                        setMetaForm({ ...metaForm, openingBalance: prevClosingBalance })
                      }
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--color-primary-green)',
                        fontWeight: 700,
                        fontSize: 12,
                        cursor: 'pointer',
                      }}
                    >
                      Carry forward prev month ({formatNu(prevClosingBalance)})
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  step="0.01"
                  value={metaForm.openingBalance ?? ''}
                  onChange={(e) =>
                    setMetaForm({ ...metaForm, openingBalance: Number(e.target.value || 0) })
                  }
                />
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <label>Project Name</label>
                <input
                  type="text"
                  value={metaForm.projectName}
                  onChange={(e) => setMetaForm({ ...metaForm, projectName: e.target.value })}
                />
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <label>Form Code</label>
                <input
                  type="text"
                  value={metaForm.formCode}
                  onChange={(e) => setMetaForm({ ...metaForm, formCode: e.target.value })}
                />
              </div>

              <div className="imprest-entry-row">
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Prepared By</label>
                  <input
                    type="text"
                    value={metaForm.preparedBy}
                    onChange={(e) => setMetaForm({ ...metaForm, preparedBy: e.target.value })}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Verified By</label>
                  <input
                    type="text"
                    value={metaForm.verifiedBy}
                    onChange={(e) => setMetaForm({ ...metaForm, verifiedBy: e.target.value })}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Checked By</label>
                  <input
                    type="text"
                    value={metaForm.checkedBy}
                    onChange={(e) => setMetaForm({ ...metaForm, checkedBy: e.target.value })}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Approved By</label>
                  <input
                    type="text"
                    value={metaForm.approvedBy}
                    onChange={(e) => setMetaForm({ ...metaForm, approvedBy: e.target.value })}
                  />
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: 10,
                  paddingTop: 10,
                  borderTop: '1px solid var(--border)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setShowSettingsModal(false)}
                  className="btn btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="btn btn-primary">
                  {saving ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unified Export Modal */}
      {showExportModal && (
        <div style={modalBackdropStyle}>
          <div style={{ ...modalBoxStyle, maxWidth: 480 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingBottom: 12,
                borderBottom: '1px solid var(--border)',
              }}
            >
              <h3 style={{ margin: 0 }}>Export Statement — {formatMonthTitle(selectedMonth)}</h3>
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="btn btn-secondary"
                style={{ padding: '4px 10px' }}
              >
                Close
              </button>
            </div>

            <div style={{ marginTop: 14, display: 'grid', gap: 12 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Download Format</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setExportOpts({ ...exportOpts, format: 'excel' })}
                    className={`btn ${exportOpts.format === 'excel' ? 'btn-primary' : 'btn-secondary'}`}
                  >
                    Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportOpts({ ...exportOpts, format: 'pdf' })}
                    className={`btn ${exportOpts.format === 'pdf' ? 'btn-primary' : 'btn-secondary'}`}
                  >
                    PDF / Print
                  </button>
                </div>
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <label>What to Download (Entry Type)</label>
                <select
                  value={exportOpts.entryType}
                  onChange={(e) =>
                    setExportOpts({ ...exportOpts, entryType: e.target.value as any })
                  }
                >
                  <option value="ALL">All Entries (Cash Received + Expenses)</option>
                  <option value="PAYMENT">Expenses / Payments Only</option>
                  <option value="CASH_RECEIVED">Cash Received Only</option>
                </select>
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <label>Filter by Expense Group</label>
                <select
                  value={exportOpts.expenseGroup}
                  onChange={(e) =>
                    setExportOpts({ ...exportOpts, expenseGroup: e.target.value })
                  }
                >
                  <option value="ALL">All Expense Groups</option>
                  {expenseOptions.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>

              <div className="imprest-entry-row">
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>From Date (Optional)</label>
                  <DateField value={exportOpts.dateFrom} onChange={(v) => setExportOpts({ ...exportOpts, dateFrom: v })} clearable />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>To Date (Optional)</label>
                  <DateField value={exportOpts.dateTo} onChange={(v) => setExportOpts({ ...exportOpts, dateTo: v })} clearable />
                </div>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={exportOpts.includeSignatures}
                  onChange={(e) =>
                    setExportOpts({ ...exportOpts, includeSignatures: e.target.checked })
                  }
                />
                Include Signature Section (Prepared &amp; Approved)
              </label>

              <div
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '8px 12px',
                  fontSize: 12.5,
                  color: 'var(--text-muted)',
                }}
              >
                Matching rows to export: <strong>{getExportRows().length}</strong>
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: 10,
                  paddingTop: 10,
                  borderTop: '1px solid var(--border)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setShowExportModal(false)}
                  className="btn btn-secondary"
                >
                  Cancel
                </button>
                <button type="button" onClick={runUnifiedExport} className="btn btn-primary">
                  Download {exportOpts.format === 'excel' ? 'Excel' : 'PDF'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Original Bill Viewer & Download Modal */}
      {billViewerEntry && (
        <div style={modalBackdropStyle} onClick={() => setBillViewerEntry(null)}>
          <div
            style={{ ...modalBoxStyle, maxWidth: 820 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
                  {billViewerEntry.billUrl ? 'Bill Preview' : 'Attach Bill'} — Inv: {billViewerEntry.invoiceNo || '-'}
                </h3>
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 2 }}>
                  {formatDateDisplay(billViewerEntry.date)} ·{' '}
                  {formatNu(billViewerEntry.payment || billViewerEntry.amountReceived)} ·{' '}
                  {billViewerEntry.ledgerHead || billViewerEntry.expenses}
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {billViewerEntry.billUrl && (
                  <a
                    href={`${billViewerEntry.billUrl}?download=1`}
                    className="btn btn-primary"
                    style={{ textDecoration: 'none', padding: '7px 14px', fontSize: 13 }}
                  >
                    Download Bill
                  </a>
                )}
                {billPdfOf(billViewerEntry.billUrl) && (
                  <a
                    href={`${billPdfOf(billViewerEntry.billUrl)}?download=1`}
                    className="btn btn-secondary"
                    style={{ textDecoration: 'none', padding: '7px 14px', fontSize: 13 }}
                  >
                    Download PDF
                  </a>
                )}
                <button
                  type="button"
                  disabled={uploadingBill}
                  onClick={openLiveCamera}
                  className="btn btn-secondary"
                  style={{
                    padding: '7px 12px',
                    fontSize: 13,
                    background: '#ecfdf5',
                    borderColor: '#10b981',
                    color: '#065f46',
                  }}
                >
                  {uploadingBill ? 'Uploading...' : 'Camera'}
                </button>
                <label
                  className="btn btn-secondary"
                  style={{
                    position: 'relative',
                    overflow: 'hidden',
                    padding: '7px 12px',
                    fontSize: 13,
                    cursor: uploadingBill ? 'not-allowed' : 'pointer',
                  }}
                >
                  {uploadingBill ? 'Uploading...' : 'Choose File'}
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    disabled={uploadingBill}
                    style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      handleAttachBillInEntry(f);
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setBillViewerEntry(null)}
                  className="btn btn-secondary"
                  style={{ padding: '7px 12px', fontSize: 13 }}
                >
                  Close
                </button>
              </div>
            </div>

            {billViewerEntry.billUrl && billPdfOf(billViewerEntry.billUrl) && (
              <div style={{ marginTop: 10, display: 'inline-flex', gap: 4, background: '#e2e8f0', padding: 3, borderRadius: 8 }}>
                <button
                  type="button"
                  onClick={() => setViewerMode('original')}
                  style={{
                    border: 'none',
                    borderRadius: 6,
                    padding: '5px 12px',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: viewerMode === 'original' ? '#fff' : 'transparent',
                  }}
                >
                  Image Preview
                </button>
                <button
                  type="button"
                  onClick={() => setViewerMode('pdf')}
                  style={{
                    border: 'none',
                    borderRadius: 6,
                    padding: '5px 12px',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: viewerMode === 'pdf' ? '#fff' : 'transparent',
                  }}
                >
                  PDF View
                </button>
              </div>
            )}

            <div
              style={{
                marginTop: 12,
                background: '#f8fafc',
                border: '1px solid var(--border)',
                borderRadius: 12,
                padding: 12,
                textAlign: 'center',
              }}
            >
              {!billViewerEntry.billUrl ? (
                <div style={{ padding: '28px 14px', color: 'var(--text-muted)', fontSize: 13.5 }}>
                  No bill attached yet. Tap <strong>Camera</strong> or <strong>Choose File</strong> above to attach one.
                </div>
              ) : (viewerMode === 'pdf' && billPdfOf(billViewerEntry.billUrl)) || billViewerEntry.billUrl.toLowerCase().endsWith('.pdf') ? (
                <iframe
                  src={viewerMode === 'pdf' && billPdfOf(billViewerEntry.billUrl) ? billPdfOf(billViewerEntry.billUrl) : billViewerEntry.billUrl}
                  title="Bill PDF"
                  style={{ width: '100%', height: 520, border: 'none', borderRadius: 8 }}
                />
              ) : (
                <img
                  src={billViewerEntry.billUrl}
                  alt="Bill Preview"
                  style={{ maxWidth: '100%', maxHeight: '68vh', objectFit: 'contain', borderRadius: 8 }}
                />
              )}
            </div>

            {billViewerEntry.narration && (
              <div style={{ marginTop: 10, fontSize: 13, color: 'var(--text-muted)' }}>
                <strong>Narration:</strong> {billViewerEntry.narration}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Native offscreen camera input (works on HTTP without display:none) */}
      <input
        id="native-camera-file-input"
        type="file"
        accept="image/*"
        capture="environment"
        disabled={uploadingBill}
        style={{ position: 'fixed', left: -9999, top: -9999, width: 1, height: 1, opacity: 0 }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          handleAttachBillInEntry(f);
        }}
      />

      {/* Live Camera Capture Modal */}
      {cameraOpen && (
        <div
          style={{ ...modalBackdropStyle, zIndex: 110 }}
          onClick={stopLiveCamera}
        >
          <div
            style={{ ...modalBoxStyle, maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Take Bill Photo</h3>
              <button
                type="button"
                onClick={stopLiveCamera}
                className="btn btn-secondary"
                style={{ padding: '5px 12px', fontSize: 12.5 }}
              >
                Close
              </button>
            </div>

            {cameraError ? (
              <div
                style={{
                  marginTop: 14,
                  background: '#fffbeb',
                  border: '1px solid #fcd34d',
                  borderRadius: 10,
                  padding: 12,
                  fontSize: 13,
                  color: '#92400e',
                  display: 'grid',
                  gap: 10,
                }}
              >
                <div>{cameraError}</div>
                <label
                  className="btn btn-primary"
                  style={{
                    position: 'relative',
                    overflow: 'hidden',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  Open Device Camera / Photo Picker
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      stopLiveCamera();
                      handleAttachBillInEntry(f);
                    }}
                  />
                </label>
              </div>
            ) : (
              <div style={{ marginTop: 12, display: 'grid', gap: 12 }}>
                <div
                  style={{
                    background: '#000',
                    borderRadius: 12,
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minHeight: 260,
                  }}
                >
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    style={{ width: '100%', maxHeight: '58vh', objectFit: 'cover' }}
                  />
                </div>
                <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <label
                    className="btn btn-secondary"
                    style={{
                      position: 'relative',
                      overflow: 'hidden',
                      cursor: 'pointer',
                    }}
                  >
                    Device Camera App
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        stopLiveCamera();
                        handleAttachBillInEntry(f);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={captureFromCamera}
                    className="btn btn-primary"
                    style={{ flex: 1, justifyContent: 'center', fontWeight: 700 }}
                  >
                    Capture Photo
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
