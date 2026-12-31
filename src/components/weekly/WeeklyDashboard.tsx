'use client';

import { useEffect, useState } from 'react';
import { SectionName, StatusTag, siteName } from '@/components/weekly/WeeklyPlanPanel';
import { WEEKLY_STATUSES, formatDay, isoDay } from '@/lib/weeklyPlanShared';

export type StatusCounts = Record<string, number>;
export type WeekCounts = { week: string; last: string; counts: StatusCounts };

type Row = {
  id: string;
  code: string;
  description: string;
  workName: string | null;
  quantity: number | null;
  unit: string | null;
  startDate: string | null;
  endDate: string | null;
  status: string;
  sectionRemarks: string | null;
  project: { id: string; name: string } | null;
  topic: { id: string; name: string } | null;
  section: { id: string; name: string } | null;
  cell: { id: string; name: string } | null;
  weeklyPlan: { weekStart: string; ownerNodeId: string | null };
  sentByUnit?: string | null; // the unit whose plan sent this to someone else
};

const ORDER = ['COMPLETED', 'ONGOING', 'NOT_STARTED', 'CANCELLED'].map((k) => WEEKLY_STATUSES.find((s) => s.key === k)!);
const sum = (c: StatusCounts) => ORDER.reduce((t, s) => t + (c[s.key] ?? 0), 0);

/** The work items behind one status box, newest week first. */
function StatusList({ status, label, version, mondayOf, onPick, onClose }: { status: string; label: string; version: number; mondayOf: (iso: string) => string; onPick: (week: string) => void; onClose: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stale = false;
    setFailed(false);
    fetch(`/api/weekly-plans?status=${status}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => !stale && setRows(d.items))
      .catch(() => !stale && setFailed(true));
    return () => {
      stale = true;
    };
  }, [status, version]);

  return (
    <div style={{ marginTop: 14 }}>
      <div className="wk-panel-head" style={{ marginBottom: 8 }}>
        <strong>{label}</strong>
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
      </div>
      {failed ? (
        <p role="alert" style={{ color: '#b03434', fontSize: 13 }}>
          Could not load the work items.
        </p>
      ) : !rows ? (
        <p className="meta">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="meta">No work items here.</p>
      ) : (
        <div className="table-scroll wk-dash-list">
          <table className="plan-table wk-table">
            <thead>
              <tr>
                <th>Week</th>
                <th>Project</th>
                <th>Code</th>
                <th>Description of work</th>
                <th>Qty.</th>
                <th>Units</th>
                <th>Section</th>
                <th>Start date</th>
                <th>End date</th>
                <th>Status</th>
                <th>Section remarks</th>
                <th>Plan</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" className="link-btn" title="Show this week's plans below" onClick={() => onPick(mondayOf(isoDay(r.weeklyPlan.weekStart)))}>
                      {formatDay(r.weeklyPlan.weekStart)}
                    </button>
                  </td>
                  <td>{siteName(r)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.code}</td>
                  <td>{r.description}</td>
                  <td>{r.quantity ?? ''}</td>
                  <td>{r.unit}</td>
                  <td>
                    {r.section ? <SectionName name={r.section.name} /> : <span className="meta">—</span>}
                    {r.cell && <div className="meta">{r.cell.name}</div>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDay(r.startDate)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDay(r.endDate)}</td>
                  <td>
                    <StatusTag status={r.status} />
                  </td>
                  <td>{r.sectionRemarks}</td>
                  <td>{!r.weeklyPlan.ownerNodeId ? 'From PC' : r.weeklyPlan.ownerNodeId === r.cell?.id ? 'Unit’s own' : r.sentByUnit ? `From ${r.sentByUnit}` : 'Section’s own'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Work items of every week by status, with one row per week; pressing a week shows its plans below. */
export default function WeeklyDashboard({
  totals,
  weeks,
  current,
  onPick,
  mondayOf,
  version,
}: {
  totals: StatusCounts;
  weeks: WeekCounts[];
  current: string;
  onPick: (week: string) => void;
  mondayOf: (iso: string) => string;
  /** Goes up when any plan changed, so an open list stays in step. */
  version: number;
}) {
  const [picked, setPicked] = useState<string | null>(null); // the status box pressed
  const all = sum(totals);
  const toggle = (k: string) => setPicked(picked === k ? null : k);
  return (
    <div className="card">
      <h3 style={{ margin: '0 0 12px' }}>
        All weeks <span className="meta">· {weeks.length} week{weeks.length === 1 ? '' : 's'} planned</span>
      </h3>
      <div className="wk-dash-tiles">
        <button type="button" className="wk-dash-tile" aria-expanded={picked === 'ALL'} onClick={() => toggle('ALL')}>
          <span className="meta">Work items</span>
          <strong>{all}</strong>
        </button>
        {ORDER.map((s) => (
          <button type="button" key={s.key} className="wk-dash-tile" aria-expanded={picked === s.key} onClick={() => toggle(s.key)} title={s.key === 'NOT_STARTED' ? 'Also items whose section has not sent a status yet' : undefined}>
            <span className="meta">
              <span className={`wk-dot wk-fill-${s.key}`} />
              {s.label}
            </span>
            <strong>{totals[s.key] ?? 0}</strong>
          </button>
        ))}
      </div>
      {picked && (
        <StatusList
          key={picked}
          status={picked}
          label={picked === 'ALL' ? 'All work items' : `${ORDER.find((s) => s.key === picked)!.label} work items`}
          version={version}
          mondayOf={mondayOf}
          onPick={onPick}
          onClose={() => setPicked(null)}
        />
      )}
      {weeks.length > 0 && (
        <div className="table-scroll wk-dash-weeks">
          <table className="plan-table wk-table">
            <thead>
              <tr>
                <th>Week</th>
                <th>Work items</th>
                {ORDER.map((s) => (
                  <th key={s.key}>{s.label}</th>
                ))}
                <th>Progress</th>
              </tr>
            </thead>
            <tbody>
              {weeks.map((w) => {
                const n = sum(w.counts);
                return (
                  <tr key={w.week} className={w.week === current ? 'wk-dash-current' : undefined}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="link-btn" aria-current={w.week === current || undefined} title="Show this week's plans below" onClick={() => onPick(w.week)}>
                        {formatDay(w.week)} – {formatDay(w.last)}
                      </button>
                    </td>
                    <td>{n}</td>
                    {ORDER.map((s) => (
                      <td key={s.key}>{w.counts[s.key] ?? 0}</td>
                    ))}
                    <td>
                      <div className="wk-dash-bar" aria-hidden="true">
                        {ORDER.filter((s) => w.counts[s.key]).map((s) => (
                          <span key={s.key} className={`wk-fill-${s.key}`} style={{ flexGrow: w.counts[s.key] }} title={`${s.label}: ${w.counts[s.key]} of ${n}`} />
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
}
