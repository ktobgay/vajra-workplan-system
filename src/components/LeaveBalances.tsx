'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { LEAVE_POLICY, leaveTypeLabel, normalizePolicyType, WORKER_LEAVE, type PersonLeaveBalance } from '@/lib/leavePolicy';
import { toLocalISODate } from '@/lib/format';

export type BalancePerson = { key: string; kind: string; id: string; name: string; eid: string | null; detail: string; department: string };
type Leave = {
  id: string;
  subjectKind: string;
  userId: string | null;
  workerId: string | null;
  driverVehicleId: string | null;
  leaveType: string;
  fromDate: string;
  toDate: string;
  totalDays: number;
  approvedFromDate: string | null;
  approvedToDate: string | null;
  approvedDays: number | null;
  finalStatus: string;
  supervisorStatus: string;
  reason: string;
  serialNo?: string | null;
  emergencyOverride?: boolean;
};

const fmtDate = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '—');
const keyOf = (lv: Leave) => `${lv.subjectKind}:${lv.userId ?? lv.workerId ?? lv.driverVehicleId}`;
const statusColor = (s: string) => (s === 'APPROVED' ? '#15803d' : s === 'NOT_APPROVED' ? '#b91c1c' : '#b45309');

export function PhaseBadge({ bal }: { bal?: PersonLeaveBalance }) {
  const phase = bal?.phase ?? 'UNKNOWN';
  return (
    <span
      style={{
        fontSize: 11,
        fontWeight: 700,
        padding: '2px 8px',
        borderRadius: 999,
        whiteSpace: 'nowrap',
        display: 'inline-block',
        background: phase === 'CONFIRMED' ? '#dcfce7' : phase === 'UNKNOWN' ? '#f3f4f6' : '#fef3c7',
        color: phase === 'CONFIRMED' ? '#166534' : phase === 'UNKNOWN' ? '#4b5563' : '#92400e',
      }}
    >
      {bal?.phaseLabel || 'Joining date not set'}
    </span>
  );
}

/** Company leave policy, as a popup. `workerTypes`: the site where MSW, OJT, foreign workers and assistants have their own types. */
export function LeavePolicyModal({ workerTypes = false, onClose }: { workerTypes?: boolean; onClose: () => void }) {
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 85, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}>
      <div className="card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 680, width: '100%', maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>Vajra Infratech Leave Policy</h3>
            <div className="meta">3 months observation + 3 months probation</div>
          </div>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
        </div>
        {workerTypes && <b style={{ fontSize: 13.5 }}>Management, technicians and drivers</b>}
        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '10px 12px', fontSize: 12.5, color: '#92400e' }}>
          <b>First 6 months:</b> every new employee completes <b>3 months observation</b> and <b>3 months probation</b>. Paid leave is not given in this time;
          only Leave Without Pay, unless it is an emergency approved by GM/HRAD. After that, Casual Leave is used before Earned Leave or Leave Without Pay.
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
          {LEAVE_POLICY.map((p) => (
            <div key={p.type} style={{ border: '1px solid #e5e7eb', borderRadius: 10, padding: '10px 12px', background: '#fff', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <b style={{ fontSize: 13 }}>{p.label}</b>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: '#b45309', background: '#fffbeb', padding: '2px 7px', borderRadius: 999 }}>{p.entitlementLabel}</span>
              </div>
              <div className="meta" style={{ fontSize: 11.5 }}>{p.condition}</div>
            </div>
          ))}
        </div>
        {workerTypes && (
          <>
            <b style={{ fontSize: 13.5 }}>MSW, OJT, foreign workers and assistants</b>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
              {WORKER_LEAVE.map((p) => (
                <div key={p.type} style={{ border: '1px solid #e5e7eb', borderRadius: 10, padding: '10px 12px', background: '#fff', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <b style={{ fontSize: 13 }}>{p.label}</b>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: '#b45309', background: '#fffbeb', padding: '2px 7px', borderRadius: 999, whiteSpace: 'nowrap' }}>{p.entitlementLabel}</span>
                </div>
              ))}
            </div>
            <div className="meta">The first 6 months rule above does not apply to them.</div>
          </>
        )}
      </div>
    </div>
  );
}

/** One person's balance, joining date and leave history, as a popup. */
export function LeaveProfileModal({
  person,
  bal,
  leaves,
  canEditJoining,
  onClose,
  onOpenLeave,
  onSaved,
}: {
  person: BalancePerson;
  bal?: PersonLeaveBalance;
  leaves: Leave[];
  canEditJoining: boolean;
  onClose: () => void;
  onOpenLeave: (lv: Leave) => void;
  onSaved: () => Promise<void> | void;
}) {
  const [joining, setJoining] = useState(bal?.joiningDate || '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const personLeaves = leaves.filter((lv) => keyOf(lv) === person.key);
  const pending = personLeaves.filter((lv) => lv.finalStatus === 'PENDING' && lv.supervisorStatus !== 'NOT_RECOMMENDED');

  async function saveJoining() {
    setSaving(true);
    setErr('');
    try {
      const res = await fetch('/api/master-data/joining-dates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: person.kind, id: person.id, joiningDate: joining || null }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setErr(d.error || 'Could not save the joining date.');
        return;
      }
      await onSaved();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}>
      <div className="card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 760, width: '100%', maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3 style={{ margin: 0 }}>{person.name}</h3>
            <div className="meta">{[person.eid, person.detail, person.department].filter(Boolean).join(' · ')}</div>
          </div>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
        </div>

        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div>
              <b>Service stage:</b> <PhaseBadge bal={bal} />
            </div>
            {bal?.joiningDate && (
              <div className="meta">
                Joined <b>{bal.joiningDate}</b> · Observation ends <b>{bal.observationEndDate}</b> · Probation ends <b>{bal.probationEndDate}</b> · Served <b>{bal.monthsServed} months</b>
              </div>
            )}
            {bal && bal.dailyRate != null && (
              <div className="meta">
                Earned Leave encashment value: <b>Nu. {bal.encashmentAmount.toLocaleString()}</b> ({bal.earnedLeaveRemaining} days × Nu. {bal.dailyRate})
              </div>
            )}
          </div>
          {canEditJoining && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                Joining date
                <input type="date" value={joining} onChange={(e) => setJoining(e.target.value)} style={{ marginLeft: 6, width: 'auto' }} />
              </label>
              <button type="button" className="btn btn-primary" disabled={saving || joining === (bal?.joiningDate || '')} style={{ fontSize: 11.5, padding: '6px 10px' }} onClick={() => void saveJoining()}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          )}
        </div>
        {err && <div style={{ color: '#b91c1c', fontSize: 13 }}>{err}</div>}

        {pending.length > 0 && (
          <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <b style={{ color: '#b91c1c', fontSize: 13 }}>Waiting for approval ({pending.length})</b>
            {pending.map((lv) => (
              <div key={lv.id} style={{ background: '#fff', border: '1px solid #fee2e2', borderRadius: 8, padding: '8px 10px', fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <b>{leaveTypeLabel(lv.leaveType, bal?.workerLeave)}</b> · {fmtDate(lv.fromDate)} → {fmtDate(lv.toDate)} (<b>{lv.totalDays}d</b>)
                  <div className="meta">{lv.reason}</div>
                </div>
                <button type="button" className="btn btn-primary" style={{ fontSize: 11.5, padding: '5px 10px' }} onClick={() => onOpenLeave(lv)}>
                  View
                </button>
              </div>
            ))}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 8 }}>
          {(bal?.rows || []).map((r) => {
            const typeLeaves = personLeaves.filter((lv) => (bal?.workerLeave ? lv.leaveType : normalizePolicyType(lv.leaveType)) === r.type);
            const open = expanded === r.type;
            return (
              <div key={r.type} style={{ border: `1px solid ${open ? '#1b3a24' : '#e5e7eb'}`, borderRadius: 10, padding: '10px 12px', background: '#fff', display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <b style={{ fontSize: 13 }}>{r.label}</b>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 800,
                      padding: '2px 8px',
                      borderRadius: 999,
                      whiteSpace: 'nowrap',
                      background: r.remaining === null ? '#f3f4f6' : r.remaining > 0 ? '#dcfce7' : '#fee2e2',
                      color: r.remaining === null ? '#374151' : r.remaining > 0 ? '#166534' : '#b91c1c',
                    }}
                  >
                    {r.remaining === null ? `${r.used}d used` : `${r.remaining}d left`}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: '#4b5563', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {r.accrued !== null && <span>Earned so far: <b>{r.accrued}d</b> ·</span>}
                  {typeLeaves.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setExpanded(open ? null : r.type)}
                      style={{ background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', borderRadius: 6, padding: '1px 6px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                    >
                      Used: {r.used}d {open ? '▲' : '▼'}
                    </button>
                  ) : (
                    <span>Used: {r.used}d</span>
                  )}
                  {r.pending > 0 && <span style={{ color: '#b45309', fontWeight: 600 }}>· Waiting: {r.pending}d</span>}
                </div>
                <div className="meta" style={{ fontSize: 11 }}>{r.condition}</div>
                {open && (
                  <div style={{ marginTop: 4, borderTop: '1px solid #e5e7eb', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {typeLeaves.map((lv) => (
                      <div key={lv.id} style={{ background: '#f8fafc', borderRadius: 6, padding: '5px 7px', fontSize: 11 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                          <b>
                            {fmtDate(lv.approvedFromDate || lv.fromDate)} → {fmtDate(lv.approvedToDate || lv.toDate)} ({lv.approvedDays ?? lv.totalDays}d)
                          </b>
                          <span style={{ fontWeight: 700, color: statusColor(lv.finalStatus) }}>{lv.finalStatus}</span>
                        </div>
                        <div className="meta" style={{ marginTop: 2 }}>{lv.reason}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div>
          <h4 style={{ margin: '0 0 8px', fontSize: 13.5 }}>Leave history ({personLeaves.length})</h4>
          {personLeaves.length === 0 ? (
            <div className="meta">No leave applications yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {personLeaves.slice(0, 20).map((lv) => (
                <button
                  type="button"
                  key={lv.id}
                  onClick={() => onOpenLeave(lv)}
                  style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: '8px 10px', fontSize: 12, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, background: '#fff', textAlign: 'left', cursor: 'pointer' }}
                >
                  <div>
                    <b>{leaveTypeLabel(lv.leaveType, bal?.workerLeave)}</b>
                    {lv.serialNo && <span className="meta"> · {lv.serialNo}</span>} · {fmtDate(lv.fromDate)} → {fmtDate(lv.toDate)} ({lv.approvedDays ?? lv.totalDays}d)
                    {lv.emergencyOverride && <EmergencyTag />}
                    <div className="meta">{lv.reason}</div>
                  </div>
                  <div style={{ fontWeight: 700, color: statusColor(lv.finalStatus) }}>{lv.finalStatus}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function EmergencyTag() {
  return (
    <span style={{ marginLeft: 6, fontSize: 10.5, background: '#fef2f2', color: '#b91c1c', padding: '1px 6px', borderRadius: 4, fontWeight: 700, whiteSpace: 'nowrap' }}>
      Emergency
    </span>
  );
}

/** Everyone's leave balance, with filters and an Excel download. */
export default function LeaveBalances({
  people,
  balances,
  leaves,
  onOpenPerson,
}: {
  people: BalancePerson[];
  balances: Record<string, PersonLeaveBalance>;
  leaves: Leave[];
  onOpenPerson: (p: BalancePerson) => void;
}) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [dept, setDept] = useState('all');

  const pendingBy = new Map<string, number>();
  for (const lv of leaves) {
    if (lv.finalStatus === 'PENDING' && lv.supervisorStatus !== 'NOT_RECOMMENDED') pendingBy.set(keyOf(lv), (pendingBy.get(keyOf(lv)) ?? 0) + 1);
  }
  const depts = Array.from(new Set(people.map((p) => p.department).filter(Boolean))).sort();
  const q = search.trim().toLowerCase();
  const rows = people.filter((p) => {
    const bal = balances[p.key];
    if (dept !== 'all' && p.department !== dept) return false;
    if (status === 'pending' && !pendingBy.get(p.key)) return false;
    if (status.startsWith('phase:') && bal?.phase !== status.slice(6)) return false;
    if (q && !`${p.name} ${p.eid ?? ''} ${p.detail} ${p.department}`.toLowerCase().includes(q)) return false;
    return true;
  });
  const usedOf = (bal: PersonLeaveBalance | undefined, type: string) => bal?.rows.find((r) => r.type === type)?.used ?? 0;
  const anyWorkerLeave = rows.some((p) => balances[p.key]?.workerLeave);
  const showPay = rows.some((p) => balances[p.key]?.dailyRate != null);

  async function exportExcel() {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Leave Balances');
    const head = ['Sl. No', 'Name', 'EID', 'Designation', 'Department', 'Joining Date', 'Service Stage', 'Earned Leave so far', 'Earned Leave used', 'Earned Leave left', 'Casual Leave left', 'Leave Without Pay used'];
    if (anyWorkerLeave) head.push('Day Leave used', 'Long Leave used');
    if (showPay) head.push('Encashment value (Nu.)');
    ws.addRow(head).font = { bold: true };
    rows.forEach((p, i) => {
      const bal = balances[p.key];
      const el = bal?.rows.find((r) => r.type === 'EARNED_LEAVE');
      const row: (string | number)[] = [i + 1, p.name, p.eid ?? '', p.detail, p.department, bal?.joiningDate || 'Not set', bal?.phaseLabel || 'Unknown', ...(bal?.workerLeave ? ['', '', '', ''] : [el?.accrued ?? 0, el?.used ?? 0, bal?.earnedLeaveRemaining ?? 0, bal?.casualRemaining ?? 0]), bal?.totalLwpUsed ?? 0];
      if (anyWorkerLeave) row.push(...(bal?.workerLeave ? [usedOf(bal, 'DAY_LEAVE'), usedOf(bal, 'LONG_LEAVE')] : ['', '']));
      if (showPay) row.push(bal?.dailyRate != null ? bal.encashmentAmount : '');
      ws.addRow(row);
    });
    ws.columns.forEach((c) => (c.width = 16));
    const buf = await wb.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `Vajra_Leave_Balances_${toLocalISODate(new Date())}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>Leave Balances ({rows.length})</h3>
        <button type="button" className="btn btn-primary" style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }} onClick={() => void exportExcel()}>
          <Download size={14} /> Download Excel
        </button>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
        <input type="text" placeholder="Search name, EID…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 220 }} />
        <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
          <option value="all">Everyone</option>
          <option value="pending">Has leave waiting for approval</option>
          <option value="phase:CONFIRMED">Confirmed (6+ months)</option>
          <option value="phase:PROBATION">Probation (3–6 months)</option>
          <option value="phase:OBSERVATION">Observation (0–3 months)</option>
          <option value="phase:UNKNOWN">Joining date not set</option>
        </select>
        <select value={dept} onChange={(e) => setDept(e.target.value)} style={{ width: 'auto' }}>
          <option value="all">All Departments</option>
          {depts.map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
      </div>
      <div className="table-scroll">
        <table className="plan-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Joining &amp; stage</th>
              <th>Waiting</th>
              <th>Earned Leave left</th>
              <th>Casual Leave left</th>
              <th>Leave Without Pay used</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="meta" style={{ textAlign: 'center', padding: 24 }}>Nobody matches.</td>
              </tr>
            ) : (
              rows.map((p) => {
                const bal = balances[p.key];
                const el = bal?.rows.find((r) => r.type === 'EARNED_LEAVE');
                const cl = bal?.rows.find((r) => r.type === 'CASUAL_LEAVE');
                const waiting = pendingBy.get(p.key) ?? 0;
                return (
                  <tr key={p.key}>
                    <td>
                      <button
                        type="button"
                        onClick={() => onOpenPerson(p)}
                        style={{ background: 'none', border: 0, padding: 0, fontWeight: 700, color: '#1b3a24', textDecoration: 'underline', cursor: 'pointer', textAlign: 'left', fontSize: 13 }}
                      >
                        {p.name}
                      </button>
                      <div className="meta">{[p.eid, p.detail, p.department].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td>
                      <div><b>{bal?.joiningDate || 'Not set'}</b></div>
                      <PhaseBadge bal={bal} />
                    </td>
                    <td>{waiting > 0 ? <b style={{ color: '#b91c1c' }}>{waiting}</b> : <span className="meta">—</span>}</td>
                    {bal?.workerLeave ? (
                      <td colSpan={2}>
                        Day Leave <b>{usedOf(bal, 'DAY_LEAVE')}d</b> used · Long Leave <b>{usedOf(bal, 'LONG_LEAVE')}d</b> used
                      </td>
                    ) : (
                      <>
                        <td><b>{el?.remaining ?? 0}d</b> <span className="meta">of {el?.accrued ?? 0}d</span></td>
                        <td><b>{cl?.remaining ?? 0}d</b> <span className="meta">of {cl?.accrued ?? 0}d</span></td>
                      </>
                    )}
                    <td>{bal?.totalLwpUsed ?? 0}d</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

