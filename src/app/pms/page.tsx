'use client';

import { useCallback, useEffect, useState } from 'react';
import ExcelJS from 'exceljs';
import { Award, CheckCircle2, Download, Search, Star } from 'lucide-react';
import type { PmsAssessmentRecord, PmsAssessorReminder, PmsConfig, PmsHrFollowupRecord, PmsTier } from '@/lib/pms';
import PmsAdminPanel from '@/components/pms/PmsAdminPanel';
import { localMonth, computePmsGrade, computeWeightedPmsMetrics, formatTierLabel, getDefaultAssessmentPeriod, getDefaultDueDateForPeriod } from '@/lib/pms';

type PmsSubject = {
  subjectKind: 'USER' | 'WORKER' | 'DRIVER';
  subjectId: string;
  name: string;
  designation: string;
  departmentId: string;
  departmentName: string;
  defaultTier: PmsTier;
  isSelf?: boolean;
  canAssess: boolean;
};

export default function PmsPage() {
  const [period, setPeriod] = useState(() => getDefaultAssessmentPeriod());
  const [currentMonth, setCurrentMonth] = useState(() => localMonth());
  const [periodOpenForAssessor, setPeriodOpenForAssessor] = useState(true);
  const [myReminder, setMyReminder] = useState<PmsAssessorReminder | null>(null);
  const [availablePeriods, setAvailablePeriods] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<PmsConfig | null>(null);
  const [subjects, setSubjects] = useState<PmsSubject[]>([]);
  const [assessments, setAssessments] = useState<PmsAssessmentRecord[]>([]);
  const [deptAssessors, setDeptAssessors] = useState<Array<{ orgNodeId: string; orgNodeName: string; assessorName: string }>>([]);
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [tierFilter, setTierFilter] = useState<'ALL' | PmsTier>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ASSESSED' | 'PENDING'>('ALL');
  const [gradeFilter, setGradeFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<'NAME_ASC' | 'SCORE_DESC' | 'SCORE_ASC' | 'DEPT_ASC'>('NAME_ASC');
  const [toast, setToast] = useState('');

  // Active assessment modal
  const [activeSub, setActiveSub] = useState<PmsSubject | null>(null);
  const [formTier, setFormTier] = useState<PmsTier>('BELOW_SUPERVISOR');
  const [formScores, setFormScores] = useState<Record<string, number>>({});
  const [formCritRemarks, setFormCritRemarks] = useState<Record<string, string>>({});
  const [formRemarks, setFormRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [actorInfo, setActorInfo] = useState<{ id: string; name: string; isAdminOrDirector: boolean; isHrHead?: boolean; canSeeHrMatrix?: boolean } | null>(null);
  const [hrFollowups, setHrFollowups] = useState<PmsHrFollowupRecord[]>([]);
  const [pmsViewTab, setPmsViewTab] = useState<'ASSESSMENTS' | 'HR_FOLLOWUP' | 'SETTINGS'>('ASSESSMENTS');
  const [activeHrItem, setActiveHrItem] = useState<PmsHrFollowupRecord | null>(null);
  const [hrDecision, setHrDecision] = useState('Training Scheduled');
  const [hrOwner, setHrOwner] = useState('');
  const [hrTargetDate, setHrTargetDate] = useState('');
  const [hrStatus, setHrStatus] = useState('IN_PROGRESS');
  const [hrActionTaken, setHrActionTaken] = useState('');
  const [hrWeekLabel, setHrWeekLabel] = useState('');
  const [hrWeekProgress, setHrWeekProgress] = useState('On Track');
  const [hrWeekNote, setHrWeekNote] = useState('');
  const [hrSaving, setHrSaving] = useState(false);

  // Advance Anonymous Export Modal state
  const [exportOpen, setExportOpen] = useState(false);
  const [expFormat, setExpFormat] = useState<'excel' | 'pdf'>('excel');
  const [expExcelStyle, setExpExcelStyle] = useState<'consolidated' | 'multisheet'>('consolidated');
  const [expDept, setExpDept] = useState('ALL');
  const [expTier, setExpTier] = useState<'ALL' | PmsTier>('ALL');
  const [expStatus, setExpStatus] = useState<'ALL' | 'ASSESSED' | 'PENDING'>('ALL');
  const [expScope, setExpScope] = useState<'filtered' | 'selected'>('filtered');
  const [expSelectedKeys, setExpSelectedKeys] = useState<Set<string>>(new Set());
  const [expSearch, setExpSearch] = useState('');
  const [exporting, setExporting] = useState(false);

  const loadPms = useCallback(async (targetPeriod: string, silent = false) => {
    if (!silent) setLoading(true);
    setAccessDenied(false);
    try {
      const res = await fetch(`/api/pms?period=${encodeURIComponent(targetPeriod)}`, { cache: 'no-store' });
      if (res.status === 403 || res.status === 401) {
        setAccessDenied(true);
        return;
      }
      if (res.ok) {
        const d = await res.json();
        setActorInfo(d.actor || null);
        setConfig(d.config);
        setSubjects(d.subjects || []);
        setAssessments(d.assessments || []);
        setDeptAssessors(d.deptAssessorsDisplay || []);
        setHrFollowups(Array.isArray(d.hrFollowups) ? d.hrFollowups : []);
        setMyReminder(d.myReminder || null);
        if (typeof d.periodOpenForAssessor === 'boolean') setPeriodOpenForAssessor(d.periodOpenForAssessor);
        if (d.currentMonth) setCurrentMonth(d.currentMonth);
        if (Array.isArray(d.availablePeriods)) setAvailablePeriods(d.availablePeriods);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPms(period, false);
  }, [period, loadPms]);

  // Silent live sync (does not interrupt active assessment form or HR update form)
  useEffect(() => {
    if (activeSub || rulesOpen || activeHrItem) return;
    const sync = () => {
      if (document.visibilityState === 'visible') {
        void loadPms(period, true);
      }
    };
    const timer = setInterval(sync, 10000);
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [period, activeSub, rulesOpen, activeHrItem, loadPms]);

  const assessListBySubject = new Map<string, PmsAssessmentRecord[]>();
  for (const a of assessments) {
    const k = `${a.subjectKind}:${a.subjectId}`;
    const arr = assessListBySubject.get(k) || [];
    arr.push(a);
    assessListBySubject.set(k, arr);
  }
  const assessMap = new Map(
    subjects.map((s) => {
      const k = `${s.subjectKind}:${s.subjectId}`;
      const list = assessListBySubject.get(k) || [];
      const mine = list.find((a) => a.assessorId === actorInfo?.id) || list[0];
      return [k, mine] as const;
    })
  );
  const departments = Array.from(new Set(subjects.map((s) => s.departmentName))).sort();

  const filtered = subjects
    .filter((s) => {
      const existing = assessMap.get(`${s.subjectKind}:${s.subjectId}`);
      const effTier = existing?.tier || s.defaultTier;
      if (deptFilter !== 'ALL' && s.departmentName !== deptFilter) return false;
      if (tierFilter !== 'ALL' && effTier !== tierFilter) return false;
      if (statusFilter === 'ASSESSED' && !existing) return false;
      if (statusFilter === 'PENDING' && existing) return false;
      if (gradeFilter !== 'ALL') {
        if (!existing || existing.grade !== gradeFilter) return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (!`${s.name} ${s.designation} ${s.departmentName}`.toLowerCase().includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'DEPT_ASC') return a.departmentName.localeCompare(b.departmentName) || a.name.localeCompare(b.name);
      if (sortBy === 'SCORE_DESC' || sortBy === 'SCORE_ASC') {
        const sa = assessMap.get(`${a.subjectKind}:${a.subjectId}`)?.percentage ?? -1;
        const sb = assessMap.get(`${b.subjectKind}:${b.subjectId}`)?.percentage ?? -1;
        return sortBy === 'SCORE_DESC' ? sb - sa : sa - sb;
      }
      return a.name.localeCompare(b.name);
    });

  function openAssessModal(sub: PmsSubject) {
    const existing = assessMap.get(`${sub.subjectKind}:${sub.subjectId}`);
    const tier = existing?.tier || sub.defaultTier;
    setActiveSub(sub);
    setFormTier(tier);
    setFormScores(existing?.scores ? { ...existing.scores } : {});
    setFormCritRemarks(existing?.criterionRemarks ? { ...existing.criterionRemarks } : {});
    setFormRemarks(existing?.remarks || '');
  }

  async function submitAssessment(e: React.FormEvent) {
    e.preventDefault();
    if (!activeSub || !config) return;
    const critList = formTier === 'ABOVE_SUPERVISOR' ? config.aboveCriteria : config.belowCriteria;
    const maxR = config.maxRating || 4;
    for (const c of critList) {
      const s = Number(formScores[c.id] ?? 0);
      if ((s <= 1 || s >= maxR) && !(formCritRemarks[c.id] || '').trim()) {
        alert(`Please enter a remark for "${c.title}" because the rating is ${s <= 1 ? '1 or below' : maxR}.`);
        return;
      }
    }
    setSaving(true);
    try {
      const res = await fetch('/api/pms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period,
          subjectKind: activeSub.subjectKind,
          subjectId: activeSub.subjectId,
          subjectName: activeSub.name,
          designation: activeSub.designation,
          departmentId: activeSub.departmentId,
          departmentName: activeSub.departmentName,
          tier: formTier,
          scores: formScores,
          criterionRemarks: formCritRemarks,
          remarks: formRemarks,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(d.error || 'Failed to save assessment');
        return;
      }
      setToast(`Saved PMS assessment for ${activeSub.name}`);
      setTimeout(() => setToast(''), 3000);
      setActiveSub(null);
      await loadPms(period);
    } finally {
      setSaving(false);
    }
  }

  // Compute anonymous merged metrics for any subject (NEVER exposes assessor names)
  function getSubjectAnonymousSummary(sub: PmsSubject) {
    const key = `${sub.subjectKind}:${sub.subjectId}`;
    const recs = assessListBySubject.get(key) || [];
    const effTier: PmsTier = recs[0]?.tier || sub.defaultTier;
    const critList = config ? (effTier === 'ABOVE_SUPERVISOR' ? config.aboveCriteria : config.belowCriteria) : [];
    const scaleMax = config?.maxRating || 10;

    if (recs.length === 0) {
      return {
        recs,
        effTier,
        critList,
        weightedScore: null as number | null,
        percentage: null as number | null,
        grade: 'Pending',
        wordRating: '-',
        recommendation: '-',
        remarks: '',
      };
    }

    const avgScores: Record<string, number> = {};
    for (const c of critList) {
      const vals = recs.map((r) => r.scores?.[c.id]).filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
      if (vals.length > 0) {
        avgScores[c.id] = Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
      }
    }
    const m = computeWeightedPmsMetrics(avgScores, critList, scaleMax);
    const mergedRemarks = recs.map((r) => r.remarks).filter(Boolean).join(' | ');
    return {
      recs,
      effTier,
      critList,
      weightedScore: m.totalScore,
      percentage: m.percentage,
      grade: m.grade,
      wordRating: m.wordRating,
      recommendation: m.recommendation,
      remarks: mergedRemarks,
    };
  }

  const exportCandidates = subjects.filter((s) => {
    const sum = getSubjectAnonymousSummary(s);
    if (expDept !== 'ALL' && s.departmentName !== expDept) return false;
    if (expTier !== 'ALL' && sum.effTier !== expTier) return false;
    if (expStatus === 'ASSESSED' && sum.recs.length === 0) return false;
    if (expStatus === 'PENDING' && sum.recs.length > 0) return false;
    if (expSearch.trim()) {
      const q = expSearch.trim().toLowerCase();
      if (!`${s.name} ${s.designation} ${s.departmentName}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const exportFinalList =
    expScope === 'selected'
      ? exportCandidates.filter((s) => expSelectedKeys.has(`${s.subjectKind}:${s.subjectId}`))
      : exportCandidates;

  async function runAnonymousExport() {
    if (exportFinalList.length === 0) {
      alert('No employees match the selected export filters.');
      return;
    }
    setExporting(true);
    try {
      if (expFormat === 'excel') {
        const wb = new ExcelJS.Workbook();
        if (expExcelStyle === 'consolidated') {
          const ws = wb.addWorksheet(`PMS_${period}`);
          const cols = [
            'Period',
            'Employee Name',
            'Designation',
            'Department',
            'Tier',
            'Assessments Count',
            `Weighted Score (/${maxRating})`,
            'Percentage %',
            'Grade',
            'Word Rating',
            'Recommendation',
            'Anonymous Remarks',
          ];
          ws.addRow(cols);
          ws.getRow(1).font = { bold: true };
          for (const s of exportFinalList) {
            const sum = getSubjectAnonymousSummary(s);
            ws.addRow([
              period,
              s.name,
              s.designation,
              s.departmentName,
              sum.effTier ? formatTierLabel(sum.effTier) : '',
              sum.recs.length,
              sum.weightedScore !== null ? sum.weightedScore : '',
              sum.percentage !== null ? sum.percentage : '',
              sum.grade,
              sum.wordRating,
              sum.recommendation,
              sum.remarks,
            ]);
          }
          cols.forEach((_, idx) => {
            ws.getColumn(idx + 1).width = idx === 1 || idx === 3 || idx === 11 ? 26 : 18;
          });
        } else {
          // Multi-sheet anonymous individual criterion breakdown
          const usedNames = new Set<string>();
          for (const s of exportFinalList) {
            const sum = getSubjectAnonymousSummary(s);
            let base = s.name.replace(/[\\/?*[\]:]/g, '').slice(0, 26) || 'Employee';
            let sheetName = base;
            let n = 2;
            while (usedNames.has(sheetName)) {
              sheetName = `${base.slice(0, 22)}_${n++}`;
            }
            usedNames.add(sheetName);
            const ws = wb.addWorksheet(sheetName);
            ws.addRow(['CONFIDENTIAL PMS PERFORMANCE REPORT (ASSESSOR ANONYMOUS)']);
            ws.getRow(1).font = { bold: true, size: 13 };
            ws.addRow(['Period', period, 'Department', s.departmentName]);
            ws.addRow(['Employee', s.name, 'Designation', s.designation]);
            ws.addRow(['Employee Group', formatTierLabel(sum.effTier), 'Weighted Score', sum.weightedScore !== null ? `${sum.weightedScore} / ${maxRating} (${sum.percentage}%)` : 'Pending']);
            ws.addRow(['Word Rating', sum.wordRating, 'Recommendation', sum.recommendation]);
            ws.addRow([]);
            ws.addRow(['#', 'Criterion', 'Weightage %', 'Assessor 1', 'Assessor 2', 'Assessor 3', 'Average', 'Weighted']);
            ws.getRow(7).font = { bold: true };
            sum.critList.forEach((c, idx) => {
              const r1 = sum.recs[0]?.scores?.[c.id];
              const r2 = sum.recs[1]?.scores?.[c.id];
              const r3 = sum.recs[2]?.scores?.[c.id];
              const valid = [r1, r2, r3].filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
              const avg = valid.length ? Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(2)) : '';
              const wVal = typeof avg === 'number' ? Number(((avg * (Number(c.weightage) || 0)) / 100).toFixed(3)) : '';
              ws.addRow([idx + 1, c.title, `${c.weightage}%`, r1 ?? '-', r2 ?? '-', r3 ?? '-', avg, wVal]);
            });
            ws.addRow([]);
            ws.addRow(['Anonymous Remarks', sum.remarks || 'None']);
            [6, 32, 14, 13, 13, 13, 13, 13].forEach((w, i) => {
              ws.getColumn(i + 1).width = w;
            });
          }
        }
        const buf = await wb.xlsx.writeBuffer();
        const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `vajra_pms_anonymous_${expDept === 'ALL' ? 'all_depts' : expDept.replace(/\s+/g, '_')}_${period}.xlsx`;
        a.click();
        URL.revokeObjectURL(url);
      } else {
        // Printable PDF Report (strictly without assessor names)
        const rowsHtml = exportFinalList
          .map((s, idx) => {
            const sum = getSubjectAnonymousSummary(s);
            return `<tr>
              <td>${idx + 1}</td>
              <td><b>${s.name}</b><br/><small>${s.designation}</small></td>
              <td>${s.departmentName}</td>
              <td>${formatTierLabel(sum.effTier)}</td>
              <td>${sum.recs.length}</td>
              <td><b>${sum.weightedScore !== null ? `${sum.weightedScore} / ${maxRating}` : '-'}</b></td>
              <td>${sum.percentage !== null ? `${sum.percentage}%` : '-'}</td>
              <td>${sum.wordRating}</td>
              <td>${sum.recommendation}</td>
            </tr>`;
          })
          .join('');
        const w = window.open('', '_blank', 'width=1000,height=720');
        if (w) {
          w.document.write(`<!doctype html><html><head><title>PMS Anonymous Report ${period}</title>
            <style>
              body { font-family: Arial, sans-serif; padding: 24px; color: #0f172a; }
              h1 { margin: 0 0 4px; font-size: 18px; }
              .meta { font-size: 12px; color: #475569; margin-bottom: 14px; }
              table { width: 100%; border-collapse: collapse; font-size: 12px; }
              th, td { border: 1px solid #cbd5e1; padding: 7px 8px; text-align: left; }
              th { background: #0f172a; color: #fff; }
              tr:nth-child(even) { background: #f8fafc; }
              @media print { button { display: none; } }
            </style></head><body>
            <h1>VAJRA INFRATECH — CONFIDENTIAL PMS REPORT (ASSESSOR ANONYMOUS)</h1>
            <div class="meta">Period: <b>${period}</b> · Department: <b>${expDept}</b> · Tier: <b>${expTier}</b> · Records: <b>${exportFinalList.length}</b> · Assessor Identities: <b>Protected / Omitted</b></div>
            <table><thead><tr><th>#</th><th>Employee</th><th>Department</th><th>Tier</th><th>Rounds</th><th>Weighted Score</th><th>%</th><th>Rating</th><th>Recommendation</th></tr></thead>
            <tbody>${rowsHtml}</tbody></table>
            <script>setTimeout(() => window.print(), 250);</script>
          </body></html>`);
          w.document.close();
        }
      }
      setExportOpen(false);
    } finally {
      setExporting(false);
    }
  }

  const maxRating = config?.maxRating || 10;
  const activeCriteria = config ? (formTier === 'ABOVE_SUPERVISOR' ? config.aboveCriteria : config.belowCriteria) : [];
  const liveMetrics = computeWeightedPmsMetrics(formScores, activeCriteria, maxRating);
  const liveTotal = liveMetrics.totalScore;
  const liveMax = liveMetrics.maxPossible;
  const livePct = liveMetrics.percentage;
  const liveGrade = liveMetrics.grade;

  const assessedCount = subjects.filter((s) => !!assessMap.get(`${s.subjectKind}:${s.subjectId}`)).length;
  const avgPct =
    assessments.length > 0
      ? (assessments.reduce((s, a) => s + a.percentage, 0) / assessments.length).toFixed(1)
      : '0';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Award size={24} color="#2e7d32" /> PMS — Performance Management System
          </h1>
          <div style={{ fontSize: 13, color: '#64748b', marginTop: 2 }}>
            Department-wise assessment · Rating Scale: <b>Out of {maxRating}</b> · Set up under PMS Config &amp; Matrix
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {availablePeriods.length > 0 && (
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}
              title="Saved Monthly Archives"
            >
              {availablePeriods.map((m) => (
                <option key={m} value={m}>{m === currentMonth ? `${m} (Current)` : `${m} (Saved)`}</option>
              ))}
            </select>
          )}
          <input
            type="month"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}
          />
          {!periodOpenForAssessor && !actorInfo?.isAdminOrDirector && (
            <span style={{ fontSize: 11.5, fontWeight: 700, padding: '4px 8px', borderRadius: 99, background: '#fef3c7', color: '#92400e' }}>
              Archived (Read-Only)
            </span>
          )}
          <span style={{ fontSize: 11.5, fontWeight: 700, padding: '4px 9px', borderRadius: 99, background: 'var(--green-50)', color: 'var(--color-dark-forest)', border: '1px solid var(--green-100)' }}>
            Window: 1st–10th (Due {getDefaultDueDateForPeriod(period)})
          </span>
          {!activeSub && (
            <button
              type="button"
              className="btn"
              onClick={() => setRulesOpen(true)}
              style={{ fontWeight: 700, fontSize: 12.5, background: 'var(--gold-50)', color: 'var(--color-primary-brown)', borderColor: 'rgba(199, 147, 65, 0.45)' }}
            >
              Marking Rules (1–4)
            </button>
          )}
        </div>
      </div>

      {myReminder && myReminder.pendingCount > 0 && (
        <div style={{ background: 'var(--gold-50)', color: 'var(--color-primary-brown)', border: '1.5px solid var(--color-warm-gold)', padding: '12px 16px', borderRadius: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <b style={{ fontSize: 13.5 }}>Pending Assessment Reminder ({myReminder.period})</b>
            <div style={{ fontSize: 12.5 }}>{myReminder.message}</div>
          </div>
          <span style={{ fontSize: 11.5, fontWeight: 800, padding: '4px 10px', borderRadius: 99, background: 'var(--color-warm-gold)', color: '#fff' }}>
            Due Before: {myReminder.dueDate}
          </span>
        </div>
      )}

      {toast && (
        <div style={{ background: 'var(--green-50)', color: 'var(--color-dark-forest)', border: '1px solid var(--green-100)', padding: '10px 14px', borderRadius: 10, fontWeight: 600, fontSize: 13 }}>
          {toast}
        </div>
      )}

      {!activeSub && (actorInfo?.canSeeHrMatrix || actorInfo?.isAdminOrDirector) && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={pmsViewTab === 'ASSESSMENTS' ? 'btn btn-primary' : 'btn'}
            onClick={() => setPmsViewTab('ASSESSMENTS')}
          >
            Staff Assessments ({subjects.length})
          </button>
          <button
            type="button"
            className={pmsViewTab === 'HR_FOLLOWUP' ? 'btn btn-primary' : 'btn'}
            onClick={() => setPmsViewTab('HR_FOLLOWUP')}
          >
            HR Action &amp; Weekly Follow-Up ({hrFollowups.length})
          </button>
          {actorInfo?.isAdminOrDirector && (
            <button
              type="button"
              className={pmsViewTab === 'SETTINGS' ? 'btn btn-primary' : 'btn'}
              onClick={() => setPmsViewTab('SETTINGS')}
            >
              PMS Config &amp; Matrix
            </button>
          )}
        </div>
      )}

      {!activeSub && pmsViewTab === 'SETTINGS' && actorInfo?.isAdminOrDirector && <PmsAdminPanel />}

      {!activeSub && pmsViewTab === 'HR_FOLLOWUP' && actorInfo?.canSeeHrMatrix && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>HR Action &amp; Weekly Follow-Up Queue ({period})</h2>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              Employees transferred to HR for training, counselling, PIP, or recognition. Log HR decisions and weekly progress updates.
            </div>
          </div>

          {hrFollowups.length === 0 ? (
            <div style={{ padding: 16, color: 'var(--text-muted)', background: 'var(--bg-subtle)', borderRadius: 10 }}>
              No employees transferred to HR for {period} yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {hrFollowups.map((f) => {
                const weekCount = (f.weeklyUpdates || []).length;
                const lastUpdateAt = f.weeklyUpdates?.length
                  ? f.weeklyUpdates[f.weeklyUpdates.length - 1].at
                  : f.transferredAt;
                const daysSince = Math.floor((Date.now() - new Date(lastUpdateAt).getTime()) / 86400000);
                const weeklyDue = f.hrStatus !== 'COMPLETED' && daysSince >= 7;
                return (
                  <div key={f.id} style={{ border: '1px solid var(--border-strong)', borderRadius: 12, padding: 14, background: 'var(--bg-subtle)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <b style={{ fontSize: 15 }}>{f.subjectName}</b>
                          <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: 'var(--gold-50)', color: 'var(--color-primary-brown)' }}>
                            {f.matrixCategory}
                          </span>
                          <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: f.hrStatus === 'COMPLETED' ? 'var(--green-100)' : 'var(--bg-card)', color: f.hrStatus === 'COMPLETED' ? 'var(--color-dark-forest)' : 'var(--warning)', border: '1px solid var(--border)' }}>
                            {f.hrStatus}
                          </span>
                          {weeklyDue && (
                            <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: 'var(--danger-bg)', color: 'var(--danger)' }}>
                              Weekly Update Due ({daysSince}d)
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                          {f.designation} · {f.departmentName} · Score: <b>{f.avgPercentage}%</b> · Transferred by {f.transferredBy}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: '6px 12px', fontSize: 12 }}
                        onClick={() => {
                          setActiveHrItem(f);
                          setHrDecision(f.hrDecision || 'Training Scheduled');
                          setHrOwner(f.hrOwner || actorInfo?.name || '');
                          setHrTargetDate(f.targetDate || '');
                          setHrStatus(f.hrStatus || 'IN_PROGRESS');
                          setHrActionTaken(f.hrActionTaken || '');
                          setHrWeekLabel(`Week ${(f.weeklyUpdates || []).length + 1}`);
                          setHrWeekProgress('On Track');
                          setHrWeekNote('');
                        }}
                      >
                        Update HR Decision &amp; Weekly Log ({weekCount})
                      </button>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8, fontSize: 12, background: 'var(--bg-card)', padding: 10, borderRadius: 8, border: '1px solid var(--border)' }}>
                      <div><b style={{ color: 'var(--danger)' }}>Where Lacking:</b> {(f.lackingAreas || []).join(', ') || 'None'}</div>
                      <div><b style={{ color: 'var(--color-dark-forest)' }}>Recommended Training:</b> {(f.trainingPlan || []).join(' | ') || f.actionNext}</div>
                      <div><b>Admin Note:</b> {f.adminInstruction || '—'}</div>
                    </div>

                    {(f.hrDecision || f.hrActionTaken) && (
                      <div style={{ fontSize: 12.5, background: 'var(--green-50)', border: '1px solid var(--green-100)', padding: 9, borderRadius: 8 }}>
                        <b>HR Decision:</b> {f.hrDecision || '—'} {f.hrOwner ? `· Owner: ${f.hrOwner}` : ''} {f.targetDate ? `· Target: ${f.targetDate}` : ''}
                        {f.hrActionTaken && <div style={{ marginTop: 3 }}><b>Action Taken:</b> {f.hrActionTaken}</div>}
                      </div>
                    )}

                    {(f.weeklyUpdates || []).length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <b style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Weekly Progress Updates:</b>
                        {(f.weeklyUpdates || []).slice().reverse().map((w, idx) => (
                          <div key={idx} style={{ fontSize: 12, background: 'var(--bg-card)', border: '1px solid var(--border)', padding: '6px 9px', borderRadius: 7 }}>
                            <b>{w.weekLabel}</b> · <span style={{ color: 'var(--color-primary-green)', fontWeight: 700 }}>{w.progress}</span> — {w.note} <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>({w.by}, {new Date(w.at).toLocaleDateString()})</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {!activeSub && (pmsViewTab === 'ASSESSMENTS' || (pmsViewTab === 'HR_FOLLOWUP' && !actorInfo?.canSeeHrMatrix)) && (
      <>

      {/* Summary Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
        <div className="card" style={{ padding: 14, borderTop: '3px solid var(--color-dark-forest)' }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>Total Staff in Scope</div>
          <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--text-main)' }}>{subjects.length}</div>
        </div>
        <div className="card" style={{ padding: 14, borderTop: '3px solid var(--color-primary-green)' }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>Assessed ({period})</div>
          <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--color-primary-green)' }}>{assessedCount}</div>
        </div>
        <div className="card" style={{ padding: 14, borderTop: '3px solid var(--color-warm-gold)' }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>Pending</div>
          <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--warning)' }}>{subjects.length - assessedCount}</div>
        </div>
        <div className="card" style={{ padding: 14, borderTop: '3px solid var(--color-primary-brown)' }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>Average Score</div>
          <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--color-primary-brown)' }}>{avgPct}%</div>
        </div>
      </div>

      {/* Filters */}
      <div className="card" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 200 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: '#94a3b8' }} />
          <input
            type="text"
            placeholder="Search name, designation, department…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: '100%', padding: '8px 10px 8px 32px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}
          />
        </div>
        <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}>
          <option value="ALL">All Departments</option>
          {departments.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <select value={tierFilter} onChange={(e) => setTierFilter(e.target.value as any)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}>
          <option value="ALL">All Employee Groups</option>
          <option value="BELOW_SUPERVISOR">Professional, Technical &amp; Operational</option>
          <option value="ABOVE_SUPERVISOR">Supervisor &amp; Management</option>
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as any)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}>
          <option value="ALL">All Status</option>
          <option value="ASSESSED">Assessed</option>
          <option value="PENDING">Pending</option>
        </select>
        <select value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}>
          <option value="ALL">All Grades</option>
          <option value="Outstanding">Outstanding</option>
          <option value="Exceeds Expectations">Exceeds Expectations</option>
          <option value="Meets Expectations">Meets Expectations</option>
          <option value="Needs Improvement">Needs Improvement</option>
          <option value="Unsatisfactory">Unsatisfactory</option>
        </select>
        <select value={sortBy} onChange={(e) => setSortBy(e.target.value as any)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}>
          <option value="NAME_ASC">Sort: Name (A–Z)</option>
          <option value="SCORE_DESC">Sort: Score (High → Low)</option>
          <option value="SCORE_ASC">Sort: Score (Low → High)</option>
          <option value="DEPT_ASC">Sort: Department</option>
        </select>
        {(search || deptFilter !== 'ALL' || tierFilter !== 'ALL' || statusFilter !== 'ALL' || gradeFilter !== 'ALL' || sortBy !== 'NAME_ASC') && (
          <button
            type="button"
            className="btn"
            style={{ fontSize: 12, padding: '7px 10px' }}
            onClick={() => {
              setSearch('');
              setDeptFilter('ALL');
              setTierFilter('ALL');
              setStatusFilter('ALL');
              setGradeFilter('ALL');
              setSortBy('NAME_ASC');
            }}
          >
            Reset
          </button>
        )}
      </div>

      {/* Staff Assessment Table */}
      {accessDenied ? (
        <div className="card" style={{ padding: 24, textAlign: 'center' }}>
          <h2 style={{ margin: '0 0 6px', color: '#b91c1c' }}>Confidential — Restricted Access</h2>
          <div style={{ fontSize: 13.5, color: '#64748b' }}>
            PMS (Performance Management System) is strictly confidential and only accessible to assigned Department Assessors, Admin, and Directors.
          </div>
        </div>
      ) : (
      <div className="card" style={{ overflowX: 'auto' }}>
        {loading ? (
          <div style={{ padding: 16, color: '#64748b' }}>Loading PMS roster…</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 16, color: '#64748b' }}>No staff members match your filters or your assigned assessor departments.</div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '2px solid var(--border)', background: 'var(--bg-subtle)', textAlign: 'left', color: 'var(--text-muted)' }}>
                <th style={{ padding: 10 }}>Employee / Worker</th>
                <th style={{ padding: 10 }}>Department</th>
                <th style={{ padding: 10 }}>Employee Group</th>
                <th style={{ padding: 10 }}>Score</th>
                <th style={{ padding: 10 }}>Grade</th>
                <th style={{ padding: 10 }}>Assessor</th>
                <th style={{ padding: 10 }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => {
                const subList = assessListBySubject.get(`${s.subjectKind}:${s.subjectId}`) || [];
                const a = subList.find((x) => x.assessorId === actorInfo?.id) || subList[0];
                const avgPctSub = subList.length ? Number((subList.reduce((acc, x) => acc + x.percentage, 0) / subList.length).toFixed(1)) : null;
                const tier = a?.tier || s.defaultTier;
                return (
                  <tr key={`${s.subjectKind}:${s.subjectId}`} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: 10 }}>
                      <b style={{ color: 'var(--text-main)' }}>{s.name}</b>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{s.designation} · {s.subjectKind}</div>
                    </td>
                    <td style={{ padding: 10 }}>{s.departmentName}</td>
                    <td style={{ padding: 10 }}>
                      <span style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '3px 9px',
                        borderRadius: 999,
                        background: tier === 'ABOVE_SUPERVISOR' ? 'var(--gold-50)' : 'var(--green-50)',
                        color: tier === 'ABOVE_SUPERVISOR' ? 'var(--color-primary-brown)' : 'var(--color-dark-forest)',
                        border: `1px solid ${tier === 'ABOVE_SUPERVISOR' ? 'rgba(199, 147, 65, 0.35)' : 'var(--green-100)'}`,
                      }}>
                        {formatTierLabel(tier)}
                      </span>
                    </td>
                    <td style={{ padding: 10, fontWeight: 700 }}>
                      {actorInfo?.isAdminOrDirector && subList.length > 1
                        ? `Avg ${avgPctSub}% (${subList.length} assessors)`
                        : a
                        ? `${a.totalScore} / ${a.maxPossible} (${a.percentage}%)`
                        : '—'}
                    </td>
                    <td style={{ padding: 10 }}>
                      {a ? (
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: (avgPctSub ?? a.percentage) >= 75 ? 'var(--color-primary-green)' : (avgPctSub ?? a.percentage) >= 60 ? 'var(--color-dark-forest)' : 'var(--warning)' }}>
                          {computePmsGrade(avgPctSub ?? a.percentage)}
                        </span>
                      ) : (
                        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Pending</span>
                      )}
                    </td>
                    <td style={{ padding: 10, fontSize: 12, color: 'var(--text-muted)' }}>
                      {actorInfo?.isAdminOrDirector
                        ? (subList.length ? subList.map((x) => `${x.assessorName} (${x.percentage}%)`).join(', ') : (deptAssessors.find((d) => d.orgNodeId === s.departmentId)?.assessorName || 'Not Assigned'))
                        : (a ? a.assessorName : 'Your Assessment Pending')}
                    </td>
                    <td style={{ padding: 10 }}>
                      {s.canAssess ? (
                        <button
                          type="button"
                          onClick={() => openAssessModal(s)}
                          className={a ? 'btn' : 'btn btn-primary'}
                          style={{ padding: '5px 11px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        >
                          {a ? <><CheckCircle2 size={13} /> Edit My Score</> : <><Star size={13} /> Assess</>}
                        </button>
                      ) : s.isSelf ? (
                        <span style={{ fontSize: 11.5, color: 'var(--danger)', fontWeight: 700, background: 'var(--danger-bg)', padding: '3px 8px', borderRadius: 99 }}>
                          Self (Blocked)
                        </span>
                      ) : (
                        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Restricted</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      )}
      </>
      )}

      {/* Full-Page Assessment View (replaces popup) */}
      {activeSub && config && (
        <form
          onSubmit={submitAssessment}
          className="card"
          style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, borderBottom: '1px solid var(--border)', paddingBottom: 12 }}>
            <div>
              <div style={{ fontSize: 11.5, color: 'var(--color-primary-green)', fontWeight: 700, textTransform: 'uppercase' }}>
                PMS Assessment · {period}
              </div>
              <h2 style={{ margin: '2px 0 0', fontSize: 20 }}>{activeSub.name}</h2>
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{activeSub.designation} · {activeSub.departmentName}</div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn"
                onClick={() => setRulesOpen(true)}
                style={{ fontWeight: 700, background: 'var(--gold-50)', color: 'var(--color-primary-brown)', borderColor: 'rgba(199, 147, 65, 0.45)' }}
              >
                Marking Rules (1–4)
              </button>
              <button type="button" className="btn" onClick={() => setActiveSub(null)}>
                ← Back to Staff List
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', background: 'var(--bg-subtle)', padding: 10, borderRadius: 10, border: '1px solid var(--border)' }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-main)' }}>Employee Group:</span>
            <button
              type="button"
              onClick={() => setFormTier('BELOW_SUPERVISOR')}
              className={formTier === 'BELOW_SUPERVISOR' ? 'btn btn-primary' : 'btn'}
              style={{ padding: '5px 11px', fontSize: 12 }}
            >
              Professional, Technical &amp; Operational
            </button>
            <button
              type="button"
              onClick={() => setFormTier('ABOVE_SUPERVISOR')}
              className={formTier === 'ABOVE_SUPERVISOR' ? 'btn btn-primary' : 'btn'}
              style={{ padding: '5px 11px', fontSize: 12 }}
            >
              Supervisor &amp; Management
            </button>
            <span style={{ marginLeft: 'auto', fontSize: 13.5, fontWeight: 800, color: Object.keys(formScores).length === 0 ? 'var(--text-muted)' : 'var(--color-dark-forest)' }}>
              {Object.keys(formScores).length === 0 ? 'Not Rated Yet' : `${liveTotal} / ${liveMax} (${livePct}% · ${liveGrade})`}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden', background: 'var(--bg-card)' }}>
            {activeCriteria.map((c, idx) => {
              const hasScore = formScores[c.id] !== undefined;
              const scoreVal = Number(formScores[c.id] ?? 0);
              const showRemark = hasScore && (scoreVal <= 1 || scoreVal >= maxRating);
              const remarkMissing = showRemark && !(formCritRemarks[c.id] || '').trim();
              return (
                <div
                  key={c.id}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    padding: '13px 16px',
                    borderBottom: idx < activeCriteria.length - 1 ? '1px solid var(--border)' : 'none',
                    background: idx % 2 === 0 ? 'var(--bg-card)' : 'var(--bg-subtle)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                    <div style={{ flex: '1 1 280px', minWidth: 220 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <b style={{ fontSize: 14, color: 'var(--text-main)' }}>{idx + 1}. {c.title}</b>
                        <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: 'var(--green-50)', color: 'var(--color-dark-forest)', border: '1px solid var(--green-100)', whiteSpace: 'nowrap' }}>
                          Weight {c.weightage ?? 0}%
                        </span>
                      </div>
                      {c.description && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>{c.description}</div>}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap', background: 'var(--bg-subtle)', padding: '5px 10px', borderRadius: 8, border: '1px solid var(--border-strong)' }}>
                      <input
                        type="number"
                        min={0}
                        max={maxRating}
                        step={0.1}
                        value={formScores[c.id] ?? ''}
                        placeholder="0.0"
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === '') {
                            const copy = { ...formScores };
                            delete copy[c.id];
                            setFormScores(copy);
                            return;
                          }
                          const num = Math.max(0, Math.min(maxRating, Number(raw) || 0));
                          setFormScores({ ...formScores, [c.id]: num });
                        }}
                        style={{ width: 68, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--border-strong)', background: '#fff', fontWeight: 800, fontSize: 14, textAlign: 'right', color: 'var(--color-dark-forest)' }}
                        title={`Enter score (0 to ${maxRating})`}
                      />
                      <span style={{ fontWeight: 800, color: 'var(--color-dark-forest)', fontSize: 14, whiteSpace: 'nowrap' }}>/ {maxRating}</span>
                    </div>
                  </div>

                  {showRemark && (
                    <div>
                      <input
                        type="text"
                        value={formCritRemarks[c.id] || ''}
                        onChange={(e) => setFormCritRemarks({ ...formCritRemarks, [c.id]: e.target.value })}
                        placeholder={
                          scoreVal <= 1
                            ? `Required: Explain why rating is ${scoreVal} for ${c.title} *`
                            : `Required: Explain why rating is ${scoreVal} for ${c.title} *`
                        }
                        style={{
                          width: '100%',
                          padding: '7px 10px',
                          borderRadius: 8,
                          border: remarkMissing ? '1.5px solid var(--danger)' : '1px solid var(--border)',
                          background: remarkMissing ? 'var(--danger-bg)' : '#fff',
                          fontSize: 12.5,
                          color: 'var(--text-main)',
                        }}
                      />
                      {remarkMissing && (
                        <div style={{ fontSize: 11, color: 'var(--danger)', fontWeight: 700, marginTop: 3 }}>
                          * Remark is mandatory when giving rating {scoreVal <= 1 ? '1 or below' : `${maxRating}`}.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <label style={{ fontSize: 12.5, fontWeight: 600 }}>
            Assessor Remarks / Feedback
            <textarea
              rows={3}
              value={formRemarks}
              onChange={(e) => setFormRemarks(e.target.value)}
              placeholder="Write strengths, areas for improvement, or action items…"
              style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}
            />
          </label>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setActiveSub(null)}>
              ← Back to Staff List
            </button>
            <button type="submit" disabled={saving} className="btn btn-primary" style={{ padding: '10px 20px', fontWeight: 800 }}>
              {saving ? 'Saving…' : 'Save PMS Assessment'}
            </button>
          </div>
        </form>
      )}

      {/* Marking Rules Popup (Vajra BuildFlow Theme) */}
      {rulesOpen && config && (
        <div
          onClick={() => setRulesOpen(false)}
          style={{ position: 'fixed', inset: 0, zIndex: 220, background: 'rgba(15, 42, 20, 0.52)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="card"
            style={{
              maxWidth: 880,
              width: '100%',
              maxHeight: '88vh',
              overflowY: 'auto',
              background: 'var(--bg-card)',
              color: 'var(--text-main)',
              border: '1px solid var(--border-strong)',
              boxShadow: 'var(--shadow-pop)',
              borderRadius: 16,
              padding: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border)', paddingBottom: 12 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-primary-green)', textTransform: 'uppercase' }}>PMS Marking Guide (Scale: 1 to 4)</div>
                <h2 style={{ margin: '2px 0 0', fontSize: 18, color: 'var(--text-main)' }}>Criteria Rating Rules (1 → 4)</h2>
              </div>
              <button type="button" className="btn" onClick={() => setRulesOpen(false)}>
                Close
              </button>
            </div>

            {[
              { title: 'Professional, Technical & Operational', list: config.belowCriteria, accent: 'var(--color-dark-forest)', badgeBg: 'var(--green-50)' },
              { title: 'Supervisor & Management', list: config.aboveCriteria, accent: 'var(--color-primary-brown)', badgeBg: 'var(--gold-50)' },
            ].map((grp) => (
              <div key={grp.title} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: 15, color: grp.accent }}>{grp.title}</h3>
                {grp.list.map((c, idx) => (
                  <div key={c.id} style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <b style={{ fontSize: 13.5, color: 'var(--text-main)' }}>{idx + 1}. {c.title}</b>
                      <span style={{ fontSize: 11, fontWeight: 700, color: grp.accent, background: grp.badgeBg, padding: '2px 8px', borderRadius: 99 }}>Weight: {c.weightage}%</span>
                    </div>
                    {c.rubric ? (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>
                        {[
                          { lvl: 'Rating 1', color: 'var(--danger)', bg: 'var(--danger-bg)', border: 'rgba(176, 52, 52, 0.28)', text: c.rubric.r1 },
                          { lvl: 'Rating 2', color: 'var(--warning)', bg: 'var(--gold-50)', border: 'rgba(199, 147, 65, 0.35)', text: c.rubric.r2 },
                          { lvl: 'Rating 3', color: 'var(--color-primary-green)', bg: 'var(--green-50)', border: 'var(--green-100)', text: c.rubric.r3 },
                          { lvl: 'Rating 4', color: 'var(--color-dark-forest)', bg: 'var(--green-100)', border: 'rgba(46, 125, 50, 0.35)', text: c.rubric.r4 },
                        ].map((r) => (
                          <div key={r.lvl} style={{ background: r.bg, border: `1px solid ${r.border}`, borderRadius: 8, padding: 9 }}>
                            <div style={{ fontWeight: 800, fontSize: 11.5, color: r.color, marginBottom: 4 }}>{r.lvl}</div>
                            <div style={{ fontSize: 11.5, lineHeight: 1.45, color: 'var(--text-main)' }}>{r.text}</div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{c.description || 'Rate 1 to 4 based on observed performance.'}</div>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Advance Anonymous Export Modal */}
      {exportOpen && (
        <div
          onClick={() => setExportOpen(false)}
          style={{ position: 'fixed', inset: 0, zIndex: 90, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="card"
            style={{ maxWidth: 680, width: '100%', maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
              <div>
                <div style={{ fontSize: 11.5, color: '#16a34a', fontWeight: 700, textTransform: 'uppercase' }}>
                  Confidential PMS Export · Assessor Names Excluded
                </div>
                <h2 style={{ margin: '2px 0 0', fontSize: 18 }}>Advance Report Export ({period})</h2>
              </div>
              <button type="button" className="btn" onClick={() => setExportOpen(false)}>Close</button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              <label style={{ fontSize: 12, fontWeight: 700 }}>
                Format
                <select value={expFormat} onChange={(e) => setExpFormat(e.target.value as 'excel' | 'pdf')} style={{ width: '100%', marginTop: 4, padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}>
                  <option value="excel">Excel Workbook (.xlsx)</option>
                  <option value="pdf">PDF Printable Report</option>
                </select>
              </label>

              {expFormat === 'excel' && (
                <label style={{ fontSize: 12, fontWeight: 700 }}>
                  Excel Layout
                  <select value={expExcelStyle} onChange={(e) => setExpExcelStyle(e.target.value as 'consolidated' | 'multisheet')} style={{ width: '100%', marginTop: 4, padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}>
                    <option value="consolidated">Consolidated Table (1 Sheet)</option>
                    <option value="multisheet">Employee-Wise Breakdown (Multi-Sheet)</option>
                  </select>
                </label>
              )}

              <label style={{ fontSize: 12, fontWeight: 700 }}>
                Department Filter
                <select value={expDept} onChange={(e) => setExpDept(e.target.value)} style={{ width: '100%', marginTop: 4, padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}>
                  <option value="ALL">All Departments</option>
                  {departments.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </label>

              <label style={{ fontSize: 12, fontWeight: 700 }}>
                Employee Group Filter
                <select value={expTier} onChange={(e) => setExpTier(e.target.value as any)} style={{ width: '100%', marginTop: 4, padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}>
                  <option value="ALL">All Employee Groups</option>
                  <option value="BELOW_SUPERVISOR">Professional, Technical &amp; Operational</option>
                  <option value="ABOVE_SUPERVISOR">Supervisor &amp; Management</option>
                </select>
              </label>

              <label style={{ fontSize: 12, fontWeight: 700 }}>
                Status Filter
                <select value={expStatus} onChange={(e) => setExpStatus(e.target.value as any)} style={{ width: '100%', marginTop: 4, padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}>
                  <option value="ALL">All Statuses</option>
                  <option value="ASSESSED">Assessed Only</option>
                  <option value="PENDING">Pending Only</option>
                </select>
              </label>

              <label style={{ fontSize: 12, fontWeight: 700 }}>
                Selection Scope
                <select value={expScope} onChange={(e) => setExpScope(e.target.value as 'filtered' | 'selected')} style={{ width: '100%', marginTop: 4, padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}>
                  <option value="filtered">All Matching Filters ({exportCandidates.length})</option>
                  <option value="selected">Pick Specific Employees ({expSelectedKeys.size})</option>
                </select>
              </label>
            </div>

            {expScope === 'selected' && (
              <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="text"
                    placeholder="Search employees to include…"
                    value={expSearch}
                    onChange={(e) => setExpSearch(e.target.value)}
                    style={{ flex: 1, padding: '6px 10px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: 12.5 }}
                  />
                  <button
                    type="button"
                    className="btn"
                    style={{ fontSize: 11.5, padding: '5px 9px' }}
                    onClick={() => setExpSelectedKeys(new Set(exportCandidates.map((s) => `${s.subjectKind}:${s.subjectId}`)))}
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ fontSize: 11.5, padding: '5px 9px' }}
                    onClick={() => setExpSelectedKeys(new Set())}
                  >
                    Clear
                  </button>
                </div>
                <div style={{ maxHeight: 190, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 6 }}>
                  {exportCandidates.map((s) => {
                    const k = `${s.subjectKind}:${s.subjectId}`;
                    const checked = expSelectedKeys.has(k);
                    return (
                      <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '4px 6px', borderRadius: 6, background: checked ? '#dcfce7' : '#f8fafc', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = new Set(expSelectedKeys);
                            if (e.target.checked) next.add(k);
                            else next.delete(k);
                            setExpSelectedKeys(next);
                          }}
                        />
                        <span><b>{s.name}</b> <small style={{ color: '#64748b' }}>({s.departmentName})</small></span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div style={{ fontSize: 12, color: '#0f766e', background: '#f0fdfa', border: '1px solid #99f6e4', padding: '8px 10px', borderRadius: 8 }}>
              Privacy Guarantee: Assessor names are completely omitted from all exported Excel & PDF files. Ready to export <b>{exportFinalList.length}</b> employee(s).
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setExportOpen(false)}>Cancel</button>
              <button type="button" disabled={exporting || exportFinalList.length === 0} className="btn btn-primary" onClick={() => void runAnonymousExport()}>
                {exporting ? 'Generating…' : `Export ${expFormat.toUpperCase()} (${exportFinalList.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* HR Decision & Weekly Update Modal (Admin / Director / HR Only) */}
      {activeHrItem && actorInfo?.canSeeHrMatrix && (
        <div
          onClick={() => setActiveHrItem(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 230, background: 'rgba(15, 42, 20, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              setHrSaving(true);
              try {
                const res = await fetch('/api/pms', {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: 'HR_FOLLOWUP_UPDATE',
                    period: activeHrItem.period,
                    subjectKind: activeHrItem.subjectKind,
                    subjectId: activeHrItem.subjectId,
                    hrStatus,
                    hrDecision,
                    hrOwner,
                    targetDate: hrTargetDate,
                    hrActionTaken,
                    weeklyUpdate: hrWeekNote.trim()
                      ? { weekLabel: hrWeekLabel, progress: hrWeekProgress, note: hrWeekNote.trim() }
                      : undefined,
                  }),
                });
                if (res.ok) {
                  setToast(`Updated HR action & weekly follow-up for ${activeHrItem.subjectName}`);
                  setTimeout(() => setToast(''), 3000);
                  setActiveHrItem(null);
                  await loadPms(period, true);
                }
              } finally {
                setHrSaving(false);
              }
            }}
            className="card"
            style={{ maxWidth: 680, width: '100%', maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, background: 'var(--bg-card)', boxShadow: 'var(--shadow-pop)' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border)', paddingBottom: 10 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-primary-green)', textTransform: 'uppercase' }}>HR Decision &amp; Weekly Update</div>
                <h2 style={{ margin: '2px 0 0', fontSize: 18 }}>{activeHrItem.subjectName}</h2>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{activeHrItem.designation} · {activeHrItem.departmentName} · {activeHrItem.matrixCategory}</div>
              </div>
              <button type="button" className="btn" onClick={() => setActiveHrItem(null)}>Close</button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
              <label style={{ fontSize: 12, fontWeight: 700 }}>
                HR Decision / Plan
                <select value={hrDecision} onChange={(e) => setHrDecision(e.target.value)} style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: '1px solid var(--border-strong)' }}>
                  <option value="Training Scheduled">Training Scheduled</option>
                  <option value="1-on-1 Counselling">1-on-1 Counselling</option>
                  <option value="PIP (Performance Improvement Plan)">PIP (Performance Improvement Plan)</option>
                  <option value="Warning / Memo Issued">Warning / Memo Issued</option>
                  <option value="Role / Dept Reassignment">Role / Dept Reassignment</option>
                  <option value="Recognition / Reward">Recognition / Reward</option>
                  <option value="Under Observation">Under Observation</option>
                  <option value="Case Closed">Case Closed</option>
                </select>
              </label>

              <label style={{ fontSize: 12, fontWeight: 700 }}>
                HR Status
                <select value={hrStatus} onChange={(e) => setHrStatus(e.target.value)} style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: '1px solid var(--border-strong)' }}>
                  <option value="PENDING_HR">PENDING HR REVIEW</option>
                  <option value="IN_PROGRESS">IN PROGRESS</option>
                  <option value="TRAINING_SCHEDULED">TRAINING SCHEDULED</option>
                  <option value="COUNSELLED">COUNSELLED</option>
                  <option value="COMPLETED">COMPLETED / CLOSED</option>
                </select>
              </label>

              <label style={{ fontSize: 12, fontWeight: 700 }}>
                HR Action Owner
                <input type="text" value={hrOwner} onChange={(e) => setHrOwner(e.target.value)} placeholder="HR Officer / Lead name" style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: '1px solid var(--border-strong)' }} />
              </label>

              <label style={{ fontSize: 12, fontWeight: 700 }}>
                Target Completion Date
                <input type="date" value={hrTargetDate} onChange={(e) => setHrTargetDate(e.target.value)} style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: '1px solid var(--border-strong)' }} />
              </label>
            </div>

            <label style={{ fontSize: 12, fontWeight: 700 }}>
              Action Taken / HR Decision Details
              <textarea rows={2} value={hrActionTaken} onChange={(e) => setHrActionTaken(e.target.value)} placeholder="Describe what HR decided or executed…" style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: '1px solid var(--border-strong)' }} />
            </label>

            <div style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <b style={{ fontSize: 13, color: 'var(--color-dark-forest)' }}>+ Add Weekly Progress Update</b>
              <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: 8 }}>
                <input type="text" value={hrWeekLabel} onChange={(e) => setHrWeekLabel(e.target.value)} placeholder="e.g. Week 1" style={{ padding: 7, borderRadius: 8, border: '1px solid var(--border-strong)' }} />
                <select value={hrWeekProgress} onChange={(e) => setHrWeekProgress(e.target.value)} style={{ padding: 7, borderRadius: 8, border: '1px solid var(--border-strong)' }}>
                  <option value="On Track">On Track</option>
                  <option value="Improved">Improved</option>
                  <option value="Needs Attention">Needs Attention</option>
                  <option value="No Change">No Change</option>
                  <option value="Completed">Completed</option>
                </select>
              </div>
              <textarea rows={2} value={hrWeekNote} onChange={(e) => setHrWeekNote(e.target.value)} placeholder="Weekly observation: attendance, training attendance, behaviour/skill progress…" style={{ width: '100%', padding: 8, borderRadius: 8, border: '1px solid var(--border-strong)' }} />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setActiveHrItem(null)}>Cancel</button>
              <button type="submit" disabled={hrSaving} className="btn btn-primary">
                {hrSaving ? 'Saving…' : 'Save Decision & Weekly Update'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
