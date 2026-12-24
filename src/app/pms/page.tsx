'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, BellRing, Download, Plus, Search, Send, Trash2, X } from 'lucide-react';
import { DateField, MonthField } from '@/components/DateField';
import { Combobox } from '@/components/Combobox';
import {
  HR_STATUSES,
  computePmsMatrixAnalysis,
  computeWeightedPmsMetrics,
  formatTierLabel,
  type PmsConfig,
  type PmsCriterion,
  type PmsHrStatus,
  type PmsTier,
} from '@/lib/pms';

type Kind = 'USER' | 'WORKER' | 'DRIVER';
type Subject = {
  key: string;
  kind: Kind;
  id: string;
  name: string;
  designation: string;
  unitId: string;
  unitName: string;
  defaultTier: PmsTier;
  assessorIds: string[];
  canAssess: boolean;
};
type Assessment = {
  id: string;
  period: string;
  subjectKind: Kind;
  subjectId: string;
  subjectName: string;
  tier: PmsTier;
  maxRating: number;
  scores: Record<string, number>;
  criterionRemarks: Record<string, string> | null;
  criteria: PmsCriterion[];
  totalScore: number;
  percentage: number;
  grade: string;
  matrixCategory: string;
  remarks: string;
  assessorId: string;
  assessorName: string;
  updatedAt: string;
};
type Result = {
  key: string;
  count: number;
  needed: number;
  status: 'COMPLETED' | 'PARTIAL' | 'PENDING';
  avgPercentage: number | null;
  avgScore: number | null;
  maxRating: number | null;
  grade: string | null;
  matrixCategory: string | null;
  badgeColor: string | null;
  summary: string;
  strongAreas: string[];
  lackingAreas: string[];
  trainingPlan: string[];
  actionNext: string;
  assessors: string[];
};
type Followup = {
  id: string;
  period: string;
  subjectKind: Kind;
  subjectId: string;
  subjectName: string;
  designation: string;
  unitName: string;
  avgPercentage: number;
  matrixCategory: string;
  lackingAreas: string[];
  trainingPlan: string[];
  actionNext: string;
  instruction: string;
  sentBy: string;
  sentAt: string;
  status: PmsHrStatus;
  decision: string | null;
  owner: string | null;
  targetDate: string | null;
  actionTaken: string;
  weeklyUpdates: { weekLabel: string; progress: string; note: string; by: string; at: string }[];
  logs: { by: string; note: string; status: string; at: string }[];
};
type AssessorStatus = { id: string; name: string; total: number; pending: number; reminder: { sentAt: string; dueDate: string } | null };
type Data = {
  period: string;
  defaultPeriod: string;
  dueDate: string;
  periodOpen: boolean;
  periods: string[];
  me: { id: string; name: string };
  access: { canView: boolean; isManager: boolean; isHr: boolean; isAssessor: boolean };
  config: PmsConfig;
  subjects: Subject[];
  myAssessments: Assessment[];
  results: Record<string, Result>;
  hrFollowups: Followup[];
  myReminder: { message: string; dueDate: string; sentBy: string } | null;
  users?: { id: string; name: string; designation: string | null }[];
  tree?: { id: string; name: string; depth: number }[];
  sentToHr?: string[];
  assessorStatus?: AssessorStatus[];
  assessments?: Assessment[];
};
type Tab = 'assess' | 'results' | 'hr' | 'settings';

const KIND_LABEL: Record<Kind, string> = { USER: 'Staff', WORKER: 'Worker', DRIVER: 'Driver' };
const STATUS_LABEL: Record<Result['status'], string> = { COMPLETED: 'Complete', PARTIAL: 'Part done', PENDING: 'Not marked' };
const HR_LABEL = Object.fromEntries(HR_STATUSES.map((s) => [s.key, s.label])) as Record<PmsHrStatus, string>;
const monthLabel = (p: string) => {
  const [y, m] = p.split('-').map(Number);
  return y && m ? new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : p;
};
const dmy = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB');
};
const pctClass = (p: number | null) => (p == null ? '' : p >= 75 ? 'pms-good' : p >= 60 ? 'pms-ok' : p >= 40 ? 'pms-warn' : 'pms-bad');

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error || 'Something went wrong.');
  return d;
}

export default function PmsPage() {
  const [period, setPeriod] = useState('');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('assess');

  const load = useCallback(async () => {
    const res = await fetch(`/api/pms${period ? `?period=${period}` : ''}`, { cache: 'no-store' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(d?.error || 'Could not load PMS.');
      return;
    }
    setError('');
    setData(d);
    if (!period) setPeriod(d.period);
  }, [period]);
  useEffect(() => {
    void load();
  }, [load]);

  const tabs = useMemo(() => {
    if (!data) return [];
    const t: { key: Tab; label: string; badge?: number }[] = [];
    if (data.access.isManager || data.subjects.some((s) => s.canAssess)) t.push({ key: 'assess', label: 'Assess' });
    if (data.access.isManager) t.push({ key: 'results', label: 'Results' });
    if (data.access.isHr || data.access.isManager)
      t.push({ key: 'hr', label: 'HR follow-up', badge: data.hrFollowups.filter((f) => f.status === 'PENDING_HR').length || undefined });
    if (data.access.isManager) t.push({ key: 'settings', label: 'Settings' });
    return t;
  }, [data]);
  useEffect(() => {
    if (tabs.length && !tabs.some((t) => t.key === tab)) setTab(tabs[0].key);
  }, [tabs, tab]);

  if (error) return <div className="card locked-note">{error}</div>;
  if (!data) return <div className="card">Loading…</div>;

  return (
    <div className="page-enter">
      <div className="pms-toolbar">
        <nav className="store-tabs" aria-label="PMS sections">
          {tabs.map((t) => (
            <button key={t.key} type="button" className={`store-tab${tab === t.key ? ' store-tab-active' : ''}`} onClick={() => setTab(t.key)}>
              {t.label}
              {!!t.badge && <span className="store-tab-badge">{t.badge}</span>}
            </button>
          ))}
        </nav>
        {tab !== 'settings' && (
          <div className="pms-month">
            <span className="meta">Month</span>
            <MonthField value={period || data.period} onChange={(v) => v && setPeriod(v)} />
          </div>
        )}
      </div>

      {tab === 'assess' && <AssessTab data={data} reload={load} />}
      {tab === 'results' && <ResultsTab data={data} reload={load} />}
      {tab === 'hr' && <HrTab data={data} reload={load} />}
      {tab === 'settings' && <SettingsTab data={data} reload={load} />}
    </div>
  );
}

/* ------------------------------------------------------------------ Assess */

function AssessTab({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const [q, setQ] = useState('');
  const [unit, setUnit] = useState('');
  const [show, setShow] = useState<'all' | 'todo' | 'done'>('all');
  const [open, setOpen] = useState<Subject | null>(null);

  const mineBy = useMemo(() => new Map(data.myAssessments.map((a) => [`${a.subjectKind}:${a.subjectId}`, a])), [data.myAssessments]);
  const people = data.subjects.filter((s) => s.canAssess);
  const units = [...new Set(people.map((s) => s.unitName))].sort();
  const list = people.filter((s) => {
    if (unit && s.unitName !== unit) return false;
    if (show === 'todo' && mineBy.has(s.key)) return false;
    if (show === 'done' && !mineBy.has(s.key)) return false;
    const t = q.trim().toLowerCase();
    return !t || `${s.name} ${s.designation} ${s.unitName}`.toLowerCase().includes(t);
  });
  const done = people.filter((s) => mineBy.has(s.key)).length;

  return (
    <>
      {data.myReminder && (
        <div className="pms-banner">
          <BellRing size={18} />
          <div>
            <strong>{data.myReminder.message}</strong>
            <div className="meta">
              From {data.myReminder.sentBy} · due {dmy(data.myReminder.dueDate)}
            </div>
          </div>
        </div>
      )}
      {!data.periodOpen && <div className="card locked-note">{monthLabel(data.period)} is closed. Marks for a month can be entered until the 10th of the next month.</div>}

      <div className="card">
        <div className="pms-filters">
          <div className="pms-search">
            <Search size={15} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, designation or unit" />
          </div>
          <select value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="">All units</option>
            {units.map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
          <div className="chip-row">
            {(['all', 'todo', 'done'] as const).map((k) => (
              <button key={k} type="button" className={`chip${show === k ? ' chip-active' : ''}`} onClick={() => setShow(k)}>
                {k === 'all' ? `All ${people.length}` : k === 'todo' ? `To do ${people.length - done}` : `Done ${done}`}
              </button>
            ))}
          </div>
        </div>

        <div className="table-scroll">
          <table className="pms-table">
            <thead>
              <tr>
                <th>Name</th>
                <th className="pms-hide-sm">Unit</th>
                <th>My marks</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((s) => {
                const a = mineBy.get(s.key);
                return (
                  <tr key={s.key}>
                    <td>
                      <strong>{s.name}</strong>
                      <div className="meta">
                        {[KIND_LABEL[s.kind], s.designation].filter(Boolean).join(' · ')}
                        <span className="pms-only-sm"> · {s.unitName}</span>
                      </div>
                    </td>
                    <td className="pms-hide-sm">{s.unitName}</td>
                    <td>{a ? <span className={`pms-pct ${pctClass(a.percentage)}`}>{a.percentage}% · {a.grade}</span> : <span className="meta">To do</span>}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button type="button" className={`btn ${a ? 'btn-secondary' : 'btn-primary'}`} disabled={!data.periodOpen && !a} onClick={() => setOpen(s)}>
                        {a ? (data.periodOpen ? 'Change' : 'View') : 'Assess'}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {list.length === 0 && (
                <tr>
                  <td colSpan={4} className="meta" style={{ textAlign: 'center', padding: 24 }}>
                    {people.length === 0 ? 'No one to assess. Admin names assessors for each unit in PMS settings.' : 'No one matches.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {open && (
        <AssessModal
          data={data}
          subject={open}
          existing={mineBy.get(open.key) ?? null}
          onClose={() => setOpen(null)}
          onSaved={async () => {
            setOpen(null);
            await reload();
          }}
        />
      )}
    </>
  );
}

function AssessModal({ data, subject, existing, onClose, onSaved }: { data: Data; subject: Subject; existing: Assessment | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { config } = data;
  const readOnly = !data.periodOpen;
  const [tier, setTier] = useState<PmsTier>(existing?.tier ?? subject.defaultTier);
  const [scores, setScores] = useState<Record<string, number>>(existing?.scores ?? {});
  const [crit, setCrit] = useState<Record<string, string>>(existing?.criterionRemarks ?? {});
  const [remarks, setRemarks] = useState(existing?.remarks ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const criteria = tier === 'ABOVE_SUPERVISOR' ? config.aboveCriteria : config.belowCriteria;
  const max = config.maxRating;
  const rated = criteria.filter((c) => scores[c.id] >= 1).length;
  const metrics = computeWeightedPmsMetrics(scores, criteria, max);
  const matrix = computePmsMatrixAnalysis(scores, criteria, max);
  const rubricKey = (n: number) => (`r${n}` as 'r1' | 'r2' | 'r3' | 'r4');

  async function save() {
    setErr('');
    const missing = criteria.find((c) => !(scores[c.id] >= 1));
    if (missing) return setErr(`Give a rating for "${missing.title}".`);
    const noRemark = criteria.find((c) => scores[c.id] <= 1 && !crit[c.id]?.trim());
    if (noRemark) return setErr(`Write a remark for "${noRemark.title}": it is rated ${scores[noRemark.id]}.`);
    setBusy(true);
    try {
      await send('/api/pms', 'POST', { period: data.period, subjectKind: subject.kind, subjectId: subject.id, tier, scores, criterionRemarks: crit, remarks });
      await onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!existing || !confirm(`Remove your marks for ${subject.name}?`)) return;
    setBusy(true);
    try {
      await send(`/api/pms?id=${existing.id}`, 'DELETE');
      await onSaved();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="pm-backdrop" onClick={onClose}>
      <div className="pm-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Assess ${subject.name}`}>
        <div className="pm-head">
          <div>
            <div className="meta">
              {monthLabel(data.period)} · {subject.designation || KIND_LABEL[subject.kind]} · {subject.unitName}
            </div>
            <h2 style={{ margin: '2px 0 0' }}>{subject.name}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="pm-body">
          <div className="pms-tier">
            {(['BELOW_SUPERVISOR', 'ABOVE_SUPERVISOR'] as PmsTier[]).map((t) => (
              <button key={t} type="button" disabled={readOnly} className={`chip${tier === t ? ' chip-active' : ''}`} onClick={() => setTier(t)}>
                {formatTierLabel(t)}
              </button>
            ))}
          </div>

          {criteria.map((c, i) => {
            const v = scores[c.id] ?? 0;
            const rubric = max === 4 && v >= 1 ? c.rubric?.[rubricKey(v)] : '';
            return (
              <div key={c.id} className="pms-crit">
                <div className="pms-crit-head">
                  <div>
                    <strong>
                      {i + 1}. {c.title}
                    </strong>{' '}
                    <span className="meta">{c.weightage}%</span>
                    {c.description && <div className="meta">{c.description}</div>}
                  </div>
                  <div className="pms-rate" role="radiogroup" aria-label={c.title}>
                    {Array.from({ length: max }, (_, k) => k + 1).map((n) => (
                      <button
                        key={n}
                        type="button"
                        role="radio"
                        aria-checked={v === n}
                        disabled={readOnly}
                        className={`pms-rate-btn${v === n ? ' pms-rate-on' : ''}`}
                        title={max === 4 ? c.rubric?.[rubricKey(n)] : undefined}
                        onClick={() => setScores((s) => ({ ...s, [c.id]: n }))}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
                {rubric && <div className="pms-rubric">{rubric}</div>}
                {(v >= 1 && v <= 1) || crit[c.id] ? (
                  <textarea
                    className="pms-remark"
                    rows={2}
                    disabled={readOnly}
                    value={crit[c.id] ?? ''}
                    placeholder={v <= 1 ? 'Remark (needed for a rating of 1)' : 'Remark'}
                    onChange={(e) => setCrit((r) => ({ ...r, [c.id]: e.target.value }))}
                  />
                ) : (
                  !readOnly && (
                    <button type="button" className="link-btn" onClick={() => setCrit((r) => ({ ...r, [c.id]: ' ' }))}>
                      Add remark
                    </button>
                  )
                )}
              </div>
            );
          })}

          <label className="field" style={{ marginTop: 12 }}>
            <span>Overall remarks</span>
            <textarea rows={3} disabled={readOnly} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </label>

          <div className="pms-preview">
            <div>
              <div className="meta">Score</div>
              <strong>
                {rated ? metrics.totalScore : '–'} / {max}
              </strong>
            </div>
            <div>
              <div className="meta">Percent</div>
              <strong className={pctClass(rated ? metrics.percentage : null)}>{rated ? `${metrics.percentage}%` : '–'}</strong>
            </div>
            <div>
              <div className="meta">Grade</div>
              <strong>{rated ? metrics.grade : '–'}</strong>
            </div>
            <div style={{ flex: 2 }}>
              <div className="meta">Matrix</div>
              <span className={`pms-badge pms-badge-${matrix.badgeColor}`}>{matrix.category}</span>
            </div>
          </div>
          {rated === criteria.length && matrix.trainingPlan.length > 0 && (
            <div className="pms-plan">
              <div className="meta">Training plan</div>
              <ul>
                {matrix.trainingPlan.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          )}
          {err && <div className="login-error">{err}</div>}
        </div>
        <div className="pm-foot">
          {existing && !readOnly && (
            <button type="button" className="btn btn-danger" disabled={busy} onClick={remove} style={{ marginRight: 'auto' }}>
              <Trash2 size={15} /> Remove
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {readOnly ? 'Close' : 'Cancel'}
          </button>
          {!readOnly && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
              {busy ? 'Saving…' : 'Save marks'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- Results */

function ResultsTab({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const [q, setQ] = useState('');
  const [unit, setUnit] = useState('');
  const [status, setStatus] = useState<'' | Result['status']>('');
  const [matrix, setMatrix] = useState('');
  const [open, setOpen] = useState<Subject | null>(null);
  const [remindOpen, setRemindOpen] = useState(false);

  const rows = data.subjects.map((s) => ({ s, r: data.results[s.key] }));
  const units = [...new Set(data.subjects.map((s) => s.unitName))].sort();
  const cats = [...new Set(rows.map((x) => x.r?.matrixCategory).filter((c): c is string => !!c))].sort();
  const list = rows
    .filter(({ s, r }) => {
      if (unit && s.unitName !== unit) return false;
      if (status && r?.status !== status) return false;
      if (matrix && r?.matrixCategory !== matrix) return false;
      const t = q.trim().toLowerCase();
      return !t || `${s.name} ${s.designation} ${s.unitName}`.toLowerCase().includes(t);
    })
    .sort((a, b) => (a.r?.avgPercentage ?? 999) - (b.r?.avgPercentage ?? 999) || a.s.name.localeCompare(b.s.name));
  const count = (st: Result['status']) => rows.filter((x) => x.r?.status === st).length;
  const marked = rows.filter((x) => x.r?.avgPercentage != null);
  const avg = marked.length ? (marked.reduce((a, x) => a + (x.r!.avgPercentage ?? 0), 0) / marked.length).toFixed(1) : '–';
  const sent = new Set(data.sentToHr ?? []);
  const pendingAssessors = (data.assessorStatus ?? []).filter((a) => a.pending > 0);

  return (
    <>
      <div className="stat-tile-row pms-tiles">
        {[
          ['People', rows.length],
          ['Complete', count('COMPLETED')],
          ['Part done', count('PARTIAL')],
          ['Not marked', count('PENDING')],
          ['Average', avg === '–' ? avg : `${avg}%`],
        ].map(([l, v]) => (
          <div key={l} className="stat-tile">
            <div className="stat-tile-label">{l}</div>
            <div className="stat-tile-value">{v}</div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="pms-filters">
          <div className="pms-search">
            <Search size={15} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" />
          </div>
          <select value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="">All units</option>
            {units.map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value as Result['status'] | '')}>
            <option value="">Any status</option>
            <option value="COMPLETED">Complete</option>
            <option value="PARTIAL">Part done</option>
            <option value="PENDING">Not marked</option>
          </select>
          <select value={matrix} onChange={(e) => setMatrix(e.target.value)}>
            <option value="">Any matrix</option>
            {cats.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <div className="top-actions" style={{ marginLeft: 'auto' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setRemindOpen(true)}>
              <BellRing size={15} /> Remind assessors
            </button>
            <a className="btn btn-secondary" href={`/api/pms/export?period=${data.period}`}>
              <Download size={15} /> Excel
            </a>
          </div>
        </div>
        <div className="table-scroll">
          <table className="pms-table">
            <thead>
              <tr>
                <th>Name</th>
                <th className="pms-hide-sm">Unit</th>
                <th>Marked</th>
                <th>Average</th>
                <th className="pms-hide-sm">Matrix</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map(({ s, r }) => (
                <tr key={s.key}>
                  <td>
                    <strong>{s.name}</strong>
                    <div className="meta">
                      {s.designation || KIND_LABEL[s.kind]}
                      <span className="pms-only-sm"> · {s.unitName}</span>
                      {sent.has(s.key) && ' · sent to HR'}
                    </div>
                  </td>
                  <td className="pms-hide-sm">{s.unitName}</td>
                  <td>
                    <span className={`pms-status pms-status-${r?.status ?? 'PENDING'}`}>
                      {r ? `${r.count}/${r.needed}` : '0'} · {STATUS_LABEL[r?.status ?? 'PENDING']}
                    </span>
                  </td>
                  <td>{r?.avgPercentage != null ? <span className={`pms-pct ${pctClass(r.avgPercentage)}`}>{r.avgPercentage}% · {r.grade}</span> : <span className="meta">–</span>}</td>
                  <td className="pms-hide-sm">{r?.matrixCategory ? <span className={`pms-badge pms-badge-${r.badgeColor}`}>{r.matrixCategory}</span> : ''}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button type="button" className="btn btn-secondary" onClick={() => setOpen(s)}>
                      Details
                    </button>
                  </td>
                </tr>
              ))}
              {list.length === 0 && (
                <tr>
                  <td colSpan={6} className="meta" style={{ textAlign: 'center', padding: 24 }}>
                    No one matches.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Assessors</h3>
        {(data.assessorStatus ?? []).length === 0 ? (
          <div className="meta">No assessors yet. Name them for each unit in Settings.</div>
        ) : (
          <div className="table-scroll">
            <table className="pms-table">
              <thead>
                <tr>
                  <th>Assessor</th>
                  <th>Done</th>
                  <th>Still to do</th>
                  <th>Reminded</th>
                </tr>
              </thead>
              <tbody>
                {(data.assessorStatus ?? []).map((a) => (
                  <tr key={a.id}>
                    <td>{a.name}</td>
                    <td>
                      {a.total - a.pending} / {a.total}
                    </td>
                    <td>{a.pending ? <strong className="pms-warn">{a.pending}</strong> : <span className="pms-good">None</span>}</td>
                    <td className="meta">{a.reminder ? `${dmy(a.reminder.sentAt)} · due ${dmy(a.reminder.dueDate)}` : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {open && (
        <ResultModal
          data={data}
          subject={open}
          onClose={() => setOpen(null)}
          onChanged={async () => {
            setOpen(null);
            await reload();
          }}
        />
      )}
      {remindOpen && <RemindModal data={data} pending={pendingAssessors} onClose={() => setRemindOpen(false)} onSent={reload} />}
    </>
  );
}

function ResultModal({ data, subject, onClose, onChanged }: { data: Data; subject: Subject; onClose: () => void; onChanged: () => Promise<void> }) {
  const r = data.results[subject.key];
  const list = (data.assessments ?? []).filter((a) => a.subjectKind === subject.kind && a.subjectId === subject.id);
  const assessorNames = new Map((data.users ?? []).map((u) => [u.id, u.name]));
  const alreadySent = (data.sentToHr ?? []).includes(subject.key);
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function toHr() {
    setBusy(true);
    setErr('');
    try {
      await send('/api/pms/hr', 'POST', { period: data.period, subjectKind: subject.kind, subjectId: subject.id, instruction });
      await onChanged();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  async function remove(a: Assessment) {
    if (!confirm(`Remove ${a.assessorName}'s marks for ${subject.name}?`)) return;
    setBusy(true);
    try {
      await send(`/api/pms?id=${a.id}`, 'DELETE');
      await onChanged();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="pm-backdrop" onClick={onClose}>
      <div className="pm-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={subject.name}>
        <div className="pm-head">
          <div>
            <div className="meta">
              {monthLabel(data.period)} · {subject.designation || KIND_LABEL[subject.kind]} · {subject.unitName}
            </div>
            <h2 style={{ margin: '2px 0 0' }}>{subject.name}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="pm-body">
          <div className="pms-preview">
            <div>
              <div className="meta">Marked</div>
              <strong>
                {r?.count ?? 0} / {r?.needed ?? 1}
              </strong>
            </div>
            <div>
              <div className="meta">Average</div>
              <strong className={pctClass(r?.avgPercentage ?? null)}>{r?.avgPercentage != null ? `${r.avgPercentage}%` : '–'}</strong>
            </div>
            <div>
              <div className="meta">Grade</div>
              <strong>{r?.grade ?? '–'}</strong>
            </div>
            <div style={{ flex: 2 }}>
              <div className="meta">Matrix</div>
              {r?.matrixCategory ? <span className={`pms-badge pms-badge-${r.badgeColor}`}>{r.matrixCategory}</span> : '–'}
            </div>
          </div>
          <div className="meta" style={{ margin: '0 0 6px' }}>
            Assessors for this unit: {subject.assessorIds.map((id) => assessorNames.get(id) ?? 'Former user').join(', ') || 'none named'}
          </div>
          {r?.summary && <p>{r.summary}</p>}
          <div className="pms-two">
            {r?.strongAreas.length ? (
              <div className="pms-plan">
                <div className="meta">Strong areas</div>
                <ul>
                  {r.strongAreas.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {r?.lackingAreas.length ? (
              <div className="pms-plan">
                <div className="meta">Areas to improve</div>
                <ul>
                  {r.lackingAreas.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
          {r?.trainingPlan.length ? (
            <div className="pms-plan">
              <div className="meta">Training plan</div>
              <ul>
                {r.trainingPlan.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
              {r.actionNext && (
                <div>
                  <span className="meta">Next action:</span> {r.actionNext}
                </div>
              )}
            </div>
          ) : null}

          {list.map((a) => (
            <div key={a.id} className="pms-crit">
              <div className="pms-crit-head">
                <div>
                  <strong>{a.assessorName}</strong>{' '}
                  <span className="meta">
                    {formatTierLabel(a.tier)} · {dmy(a.updatedAt)}
                  </span>
                </div>
                <div>
                  <span className={`pms-pct ${pctClass(a.percentage)}`}>
                    {a.totalScore}/{a.maxRating} · {a.percentage}% · {a.grade}
                  </span>
                  <button type="button" className="icon-delete-btn" title="Remove these marks" disabled={busy} onClick={() => remove(a)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
              <table className="pms-mini">
                <tbody>
                  {a.criteria.map((c) => (
                    <tr key={c.id}>
                      <td>{c.title}</td>
                      <td style={{ width: 60 }}>
                        <strong>{a.scores[c.id]}</strong>/{a.maxRating}
                      </td>
                      <td className="meta">{a.criterionRemarks?.[c.id]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {a.remarks && <div className="pms-rubric">{a.remarks}</div>}
            </div>
          ))}

          {list.length > 0 && (
            <label className="field" style={{ marginTop: 12 }}>
              <span>{alreadySent ? 'Already sent to HR. Send again with a new instruction (HR’s notes are kept)' : 'Instruction for HR'}</span>
              <textarea rows={2} value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="e.g. Arrange the technical refresher and review in 4 weeks" />
            </label>
          )}
          {err && <div className="login-error">{err}</div>}
        </div>
        <div className="pm-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
          {list.length > 0 && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={toHr}>
              <Send size={15} /> {alreadySent ? 'Send to HR again' : 'Send to HR'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function RemindModal({ data, pending, onClose, onSent }: { data: Data; pending: AssessorStatus[]; onClose: () => void; onSent: () => Promise<void> }) {
  const [due, setDue] = useState(data.dueDate);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function go() {
    setBusy(true);
    setMsg('');
    try {
      const d = await send('/api/pms/remind', 'POST', { period: data.period, dueDate: due, message });
      await onSent();
      setMsg(d.count ? `Reminded ${d.count} assessor${d.count === 1 ? '' : 's'}.` : 'Every assessor is done.');
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="pm-backdrop" onClick={onClose}>
      <div className="pm-panel" style={{ width: 'min(560px, 100%)' }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Remind assessors">
        <div className="pm-head">
          <h2 style={{ margin: 0 }}>Remind assessors</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="pm-body">
          <p style={{ marginTop: 0 }}>
            {pending.length
              ? `${pending.length} assessor${pending.length === 1 ? '' : 's'} still have people to mark for ${monthLabel(data.period)}: ${pending.map((p) => `${p.name} (${p.pending})`).join(', ')}.`
              : `Every assessor has finished ${monthLabel(data.period)}.`}
          </p>
          <label className="field">
            <span>Due date</span>
            <DateField value={due} onChange={setDue} />
          </label>
          <label className="field">
            <span>Message (leave blank for the standard one)</span>
            <textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
          </label>
          {msg && <div className="meta">{msg}</div>}
        </div>
        <div className="pm-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || !pending.length} onClick={go}>
            <BellRing size={15} /> Send reminder
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------- HR */

function HrTab({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const [status, setStatus] = useState<'' | PmsHrStatus>('');
  const [open, setOpen] = useState<Followup | null>(null);
  const list = data.hrFollowups.filter((f) => !status || f.status === status);
  return (
    <>
      <div className="card">
        <div className="pms-filters">
          <div className="chip-row">
            <button type="button" className={`chip${!status ? ' chip-active' : ''}`} onClick={() => setStatus('')}>
              All {data.hrFollowups.length}
            </button>
            {HR_STATUSES.map((s) => (
              <button key={s.key} type="button" className={`chip${status === s.key ? ' chip-active' : ''}`} onClick={() => setStatus(s.key)}>
                {s.label} {data.hrFollowups.filter((f) => f.status === s.key).length}
              </button>
            ))}
          </div>
        </div>
        <div className="table-scroll">
          <table className="pms-table">
            <thead>
              <tr>
                <th>Name</th>
                <th className="pms-hide-sm">Unit</th>
                <th>Average</th>
                <th className="pms-hide-sm">Matrix</th>
                <th>Status</th>
                <th className="pms-hide-sm">Target</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((f) => (
                <tr key={f.id}>
                  <td>
                    <strong>{f.subjectName}</strong>
                    <div className="meta">{f.designation}</div>
                  </td>
                  <td className="pms-hide-sm">{f.unitName}</td>
                  <td>
                    <span className={`pms-pct ${pctClass(f.avgPercentage)}`}>{f.avgPercentage}%</span>
                  </td>
                  <td className="pms-hide-sm">{f.matrixCategory}</td>
                  <td>
                    <span className={`pms-hr pms-hr-${f.status}`}>{HR_LABEL[f.status] ?? f.status}</span>
                  </td>
                  <td className="pms-hide-sm">{dmy(f.targetDate)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button type="button" className="btn btn-secondary" onClick={() => setOpen(f)}>
                      Open
                    </button>
                  </td>
                </tr>
              ))}
              {list.length === 0 && (
                <tr>
                  <td colSpan={7} className="meta" style={{ textAlign: 'center', padding: 24 }}>
                    {data.hrFollowups.length ? 'No one with this status.' : `No one has been sent to HR for ${monthLabel(data.period)}.`}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {open && (
        <HrModal
          f={open}
          onClose={() => setOpen(null)}
          onSaved={async () => {
            setOpen(null);
            await reload();
          }}
        />
      )}
    </>
  );
}

function HrModal({ f, onClose, onSaved }: { f: Followup; onClose: () => void; onSaved: () => Promise<void> }) {
  const [status, setStatus] = useState<PmsHrStatus>(f.status === 'PENDING_HR' ? 'IN_PROGRESS' : f.status);
  const [decision, setDecision] = useState(f.decision ?? '');
  const [owner, setOwner] = useState(f.owner ?? '');
  const [targetDate, setTargetDate] = useState(f.targetDate ?? '');
  const [actionTaken, setActionTaken] = useState(f.actionTaken);
  const [weekLabel, setWeekLabel] = useState(`Week ${f.weeklyUpdates.length + 1}`);
  const [progress, setProgress] = useState('On track');
  const [weekNote, setWeekNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function save() {
    setBusy(true);
    setErr('');
    try {
      await send('/api/pms/hr', 'PATCH', { id: f.id, status, decision, owner, targetDate, actionTaken, weekly: { weekLabel, progress, note: weekNote } });
      await onSaved();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="pm-backdrop" onClick={onClose}>
      <div className="pm-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={f.subjectName}>
        <div className="pm-head">
          <div>
            <div className="meta">
              {monthLabel(f.period)} · {f.designation} · {f.unitName}
            </div>
            <h2 style={{ margin: '2px 0 0' }}>{f.subjectName}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="pm-body">
          <div className="pms-preview">
            <div>
              <div className="meta">Average</div>
              <strong className={pctClass(f.avgPercentage)}>{f.avgPercentage}%</strong>
            </div>
            <div style={{ flex: 2 }}>
              <div className="meta">Matrix</div>
              <strong>{f.matrixCategory}</strong>
            </div>
            <div style={{ flex: 2 }}>
              <div className="meta">Sent by</div>
              <strong>
                {f.sentBy} · {dmy(f.sentAt)}
              </strong>
            </div>
          </div>
          <div className="pms-banner" style={{ marginBottom: 10 }}>
            <Award size={18} />
            <div>{f.instruction}</div>
          </div>
          <div className="pms-two">
            {f.lackingAreas.length > 0 && (
              <div className="pms-plan">
                <div className="meta">Areas to improve</div>
                <ul>
                  {f.lackingAreas.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
            )}
            {f.trainingPlan.length > 0 && (
              <div className="pms-plan">
                <div className="meta">Training plan</div>
                <ul>
                  {f.trainingPlan.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="form-grid">
            <label className="field">
              <span>Status</span>
              <select value={status} onChange={(e) => setStatus(e.target.value as PmsHrStatus)}>
                {HR_STATUSES.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Decision</span>
              <input value={decision} onChange={(e) => setDecision(e.target.value)} placeholder="e.g. Training, Counselling, Warning" />
            </label>
            <label className="field">
              <span>Responsible person</span>
              <input value={owner} onChange={(e) => setOwner(e.target.value)} />
            </label>
            <label className="field">
              <span>Target date</span>
              <DateField value={targetDate} onChange={setTargetDate} clearable />
            </label>
          </div>
          <label className="field">
            <span>Action taken</span>
            <textarea rows={2} value={actionTaken} onChange={(e) => setActionTaken(e.target.value)} />
          </label>

          <h3>Weekly progress</h3>
          {f.weeklyUpdates.map((w, i) => (
            <div key={i} className="pms-log">
              <strong>{w.weekLabel}</strong> · {w.progress} — {w.note}
              <div className="meta">
                {w.by} · {dmy(w.at)}
              </div>
            </div>
          ))}
          <div className="form-grid">
            <label className="field">
              <span>Week</span>
              <input value={weekLabel} onChange={(e) => setWeekLabel(e.target.value)} />
            </label>
            <label className="field">
              <span>Progress</span>
              <select value={progress} onChange={(e) => setProgress(e.target.value)}>
                {['On track', 'Improving', 'No change', 'Getting worse', 'Done'].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            <span>This week’s note (optional)</span>
            <textarea rows={2} value={weekNote} onChange={(e) => setWeekNote(e.target.value)} />
          </label>

          {f.logs.length > 0 && (
            <details className="archive-box">
              <summary>History ({f.logs.length})</summary>
              {[...f.logs].reverse().map((l, i) => (
                <div key={i} className="pms-log">
                  {l.note}
                  <div className="meta">
                    {l.by} · {dmy(l.at)} · {HR_LABEL[l.status as PmsHrStatus] ?? l.status}
                  </div>
                </div>
              ))}
            </details>
          )}
          {err && <div className="login-error">{err}</div>}
        </div>
        <div className="pm-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Settings */

function SettingsTab({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const [cfg, setCfg] = useState<PmsConfig>(data.config);
  const [level, setLevel] = useState<'below' | 'above'>('below');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const users = data.users ?? [];
  const nameOf = new Map(users.map((u) => [u.id, u.name]));
  const listKey = level === 'below' ? 'belowCriteria' : 'aboveCriteria';
  const criteria = cfg[listKey];
  const total = criteria.reduce((a, c) => a + (Number(c.weightage) || 0), 0);

  const setCriteria = (next: PmsCriterion[]) => setCfg((c) => ({ ...c, [listKey]: next }));
  const patch = (i: number, p: Partial<PmsCriterion>) => setCriteria(criteria.map((c, k) => (k === i ? { ...c, ...p } : c)));
  const setAssessors = (unitId: string, ids: string[]) =>
    setCfg((c) => {
      const next = { ...c.unitAssessors };
      if (ids.length) next[unitId] = ids.slice(0, 3);
      else delete next[unitId];
      return { ...c, unitAssessors: next };
    });

  async function save() {
    setBusy(true);
    setMsg('');
    try {
      const d = await send('/api/pms/settings', 'PUT', cfg);
      setCfg(d.config);
      await reload();
      setMsg('Saved.');
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="card">
        <div className="pms-filters">
          <h3 style={{ margin: 0 }}>Criteria</h3>
          <label className="pms-inline">
            <span className="meta">Rating scale 1 to</span>
            <select value={cfg.maxRating} onChange={(e) => setCfg((c) => ({ ...c, maxRating: Number(e.target.value) }))}>
              {[3, 4, 5, 10].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {cfg.maxRating !== 4 && <span className="meta">The rating rules below are written for 1 to 4 and show only on that scale.</span>}
        </div>
        <div className="chip-row" style={{ marginBottom: 12 }}>
          <button type="button" className={`chip${level === 'below' ? ' chip-active' : ''}`} onClick={() => setLevel('below')}>
            {formatTierLabel('BELOW_SUPERVISOR')}
          </button>
          <button type="button" className={`chip${level === 'above' ? ' chip-active' : ''}`} onClick={() => setLevel('above')}>
            {formatTierLabel('ABOVE_SUPERVISOR')}
          </button>
        </div>
        {criteria.map((c, i) => (
          <div key={c.id} className="pms-crit">
            <div className="pms-crit-edit">
              <input value={c.title} onChange={(e) => patch(i, { title: e.target.value })} placeholder="Criterion" />
              <label className="pms-inline">
                <input type="number" min={0} max={100} value={c.weightage} onChange={(e) => patch(i, { weightage: Number(e.target.value) })} style={{ width: 70 }} />
                <span className="meta">%</span>
              </label>
              <button type="button" className="icon-delete-btn" title="Remove" disabled={criteria.length <= 1} onClick={() => setCriteria(criteria.filter((_, k) => k !== i))}>
                <Trash2 size={14} />
              </button>
            </div>
            <input className="pms-desc" value={c.description ?? ''} onChange={(e) => patch(i, { description: e.target.value })} placeholder="Short description" />
            <details>
              <summary className="meta">Rating rules (4 = best)</summary>
              {(['r4', 'r3', 'r2', 'r1'] as const).map((r) => (
                <label key={r} className="field">
                  <span>{r.slice(1)}</span>
                  <textarea rows={2} value={c.rubric?.[r] ?? ''} onChange={(e) => patch(i, { rubric: { r4: '', r3: '', r2: '', r1: '', ...c.rubric, [r]: e.target.value } })} />
                </label>
              ))}
            </details>
          </div>
        ))}
        <div className="pms-filters">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setCriteria([...criteria, { id: `${level[0]}${Date.now().toString(36)}`, title: 'New criterion', description: '', weightage: 0 }])}
          >
            <Plus size={15} /> Add criterion
          </button>
          <span className={total === 100 ? 'pms-good' : 'pms-warn'}>Weights add up to {total}%</span>
        </div>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Assessors</h3>
        <div className="meta" style={{ marginBottom: 10 }}>
          Up to 3 per unit. An assessor of a unit also marks the people in the units below it.
        </div>
        <div className="pms-units">
          {(data.tree ?? []).map((n) => {
            const ids = cfg.unitAssessors[n.id] ?? [];
            return (
              <div key={n.id} className="pms-unit">
                <div className="pms-unit-name" style={{ paddingLeft: n.depth * 18 }}>{n.name}</div>
                <div className="pms-unit-pick">
                  {ids.map((id) => (
                    <span key={id} className="picked-chip">
                      {nameOf.get(id) ?? 'Former user'}
                      <button type="button" aria-label="Remove" onClick={() => setAssessors(n.id, ids.filter((x) => x !== id))}>
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                  {ids.length < 3 && (
                    <Combobox
                      sections={[{ label: 'Users', options: users }]}
                      value=""
                      onSelect={(id) => id && !ids.includes(id) && setAssessors(n.id, [...ids, id])}
                      getLabel={(u) => u.name}
                      getSearchText={(u) => `${u.name} ${u.designation ?? ''}`}
                      placeholder="Add assessor"
                      isDisabled={(u) => ids.includes(u.id)}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="pms-save">
        {msg && <span className="meta">{msg}</span>}
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
          {busy ? 'Saving…' : 'Save settings'}
        </button>
      </div>
    </>
  );
}
