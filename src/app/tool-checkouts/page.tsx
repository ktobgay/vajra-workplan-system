'use client';

import { useEffect, useState } from 'react';
import { toLocalISODate } from '@/lib/format';
import { issuedQuantity, requisitionStatus, usedQuantity, type ToolRequisitionQty, type ToolRequisitionStatus } from '@/lib/toolRequisition';

type RequisitionRow = ToolRequisitionQty & {
  id: string;
  tool: { id: string; name: string; specification?: string | null; quantity: number | null; unit: string | null };
  group: {
    id: string;
    siteLocation: string;
    orgNode: { id: string; name: string };
    workDistribution: { id: string; distributionDate: string };
  };
};

type Filter = 'OPEN' | ToolRequisitionStatus | 'ALL';

const FILTER_LABELS: Record<Filter, string> = {
  OPEN: 'Open (awaiting issue or return)',
  REQUESTED: 'Awaiting issue',
  ISSUED: 'Issued — awaiting return',
  RETURNED: 'Returned (closed)',
  ALL: 'All',
};

const STATUS_ORDER: Record<ToolRequisitionStatus, number> = { REQUESTED: 0, ISSUED: 1, RETURNED: 2 };

function formatDate(iso: string) {
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso));
}

export default function ToolRequisitionsPage() {
  const [rows, setRows] = useState<RequisitionRow[] | null>(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [filter, setFilter] = useState<Filter>('OPEN');

  const load = async () => {
    const res = await fetch('/api/tool-checkouts');
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to load tool requisitions.');
      setRows([]);
      return;
    }
    setError('');
    setRows(await res.json());
  };

  useEffect(() => {
    load();
  }, []);

  async function patch(row: RequisitionRow, body: Record<string, number | null>) {
    setActionError('');
    const res = await fetch(`/api/work-distributions/${row.group.workDistribution.id}/groups/${row.group.id}/tools/${row.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setActionError(d.error || 'Something went wrong.');
      return;
    }
    await load();
  }

  if (rows === null) return <p>Loading…</p>;

  const visible = rows
    .filter((r) => {
      const s = requisitionStatus(r);
      if (filter === 'ALL') return true;
      if (filter === 'OPEN') return s !== 'RETURNED';
      return s === filter;
    })
    .sort((a, b) => STATUS_ORDER[requisitionStatus(a)] - STATUS_ORDER[requisitionStatus(b)]);
  const pendingCount = rows.filter((r) => requisitionStatus(r) === 'REQUESTED').length;

  return (
    <div>
      <h1>Tool Requisitions</h1>
      <p style={{ color: 'var(--text-muted)', fontSize: 13.5 }}>
        Every Tools &amp; Equipment requisition raised from Work Distribution. Issue what you actually hand over (it can
        be less than requested), then record how many came back unused — only the used quantity (issued − returned) is
        charged as Materials Expense.
      </p>

      {error && (
        <div className="card" style={{ borderColor: '#b03434', color: '#b03434' }}>
          {error}
        </div>
      )}

      {!error && (
        <>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
            <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} style={{ maxWidth: 280 }}>
              {(Object.keys(FILTER_LABELS) as Filter[]).map((f) => (
                <option key={f} value={f}>
                  {FILTER_LABELS[f]}
                </option>
              ))}
            </select>
            {pendingCount > 0 && <span className="tag tag-draft">{pendingCount} awaiting issue</span>}
          </div>

          {actionError && (
            <div className="card" style={{ borderColor: '#b03434', color: '#b03434' }}>
              {actionError}
            </div>
          )}

          <WalkInIssue onDone={load} />

          <div className="card">
            <div className="table-scroll">
              <table className="plan-table">
                <thead>
                  <tr>
                    <th>Sl. No.</th>
                    <th>Work Date</th>
                    <th>Requested by</th>
                    <th>Site</th>
                    <th>Tool / Equipment</th>
                    <th>Requested</th>
                    <th>Issued</th>
                    <th>Returned</th>
                    <th>Used</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r, i) => (
                    <RequisitionRowView key={r.id} row={r} slNo={i + 1} onPatch={(body) => patch(r, body)} />
                  ))}
                  {visible.length === 0 && (
                    <tr>
                      <td colSpan={9} style={{ color: 'var(--text-muted)' }}>
                        {filter === 'OPEN' ? 'Nothing open.' : 'No requisitions here.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function RequisitionRowView({
  row,
  slNo,
  onPatch,
}: {
  row: RequisitionRow;
  slNo: number;
  onPatch: (body: Record<string, number | null>) => void;
}) {
  const status = requisitionStatus(row);
  const issued = issuedQuantity(row);
  const unit = row.tool.unit ? ` ${row.tool.unit}` : '';
  const [issueQty, setIssueQty] = useState(String(row.quantityRequested));
  const [returnQty, setReturnQty] = useState('0');

  const linkBtn = { background: 'none', border: 'none', padding: 0, color: 'var(--text-muted)', textDecoration: 'underline', cursor: 'pointer', fontSize: 12.5 };

  return (
    <tr style={{ opacity: status === 'RETURNED' ? 0.65 : 1 }}>
      <td>{slNo}</td>
      <td>{formatDate(row.group.workDistribution.distributionDate)}</td>
      <td>{row.group.orgNode.name}</td>
      <td>{row.group.siteLocation || <span className="meta">—</span>}</td>
      <td>
        {row.tool.name}
        {row.tool.specification && <div className="meta">{row.tool.specification}</div>}
      </td>
      <td>
        {row.quantityRequested}
        {unit}
      </td>
      <td>
        {status === 'REQUESTED' ? (
          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <input
              type="number"
              min={0}
              max={row.quantityRequested}
              value={issueQty}
              onChange={(e) => setIssueQty(e.target.value)}
              style={{ width: 60 }}
              title="Quantity actually issued — can be less than requested"
            />
            <button
              className="btn btn-primary"
              type="button"
              disabled={issueQty === '' || Number(issueQty) < 0 || Number(issueQty) > row.quantityRequested}
              onClick={() => onPatch({ quantityIssued: Number(issueQty) })}
            >
              Issue
            </button>
          </span>
        ) : (
          <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
            <span>
              {issued}
              {unit}
            </span>
            {status === 'ISSUED' && (
              <button type="button" style={linkBtn} onClick={() => onPatch({ quantityIssued: null })}>
                Undo issue
              </button>
            )}
          </span>
        )}
      </td>
      <td>
        {status === 'REQUESTED' && <span className="meta">—</span>}
        {status === 'ISSUED' && (
          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <input
              type="number"
              min={0}
              max={issued ?? undefined}
              value={returnQty}
              onChange={(e) => setReturnQty(e.target.value)}
              style={{ width: 60 }}
              title="Quantity returned unused"
            />
            <button
              className="btn btn-secondary"
              type="button"
              disabled={returnQty === '' || Number(returnQty) < 0 || Number(returnQty) > (issued ?? 0)}
              onClick={() => onPatch({ quantityReturned: Number(returnQty) })}
            >
              Record return
            </button>
          </span>
        )}
        {status === 'RETURNED' && (
          <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
            <span>
              {row.quantityReturned}
              {unit}
            </span>
            <button type="button" style={linkBtn} onClick={() => onPatch({ quantityReturned: null })}>
              Reopen
            </button>
          </span>
        )}
      </td>
      <td>
        {status === 'REQUESTED' ? (
          <span className="meta">—</span>
        ) : (
          <strong>
            {usedQuantity(row)}
            {unit}
          </strong>
        )}
      </td>
    </tr>
  );
}

// Issue something nobody requisitioned in Work Distribution: pick the day and
// the group it goes to, and it's booked as already issued.
function WalkInIssue({ onDone }: { onDone: () => void }) {
  const [date, setDate] = useState(toLocalISODate(new Date()));
  const [groups, setGroups] = useState<{ id: string; label: string }[]>([]);
  const [tools, setTools] = useState<{ id: string; name: string; specification?: string | null; unit: string | null }[]>([]);
  const [groupId, setGroupId] = useState('');
  const [toolId, setToolId] = useState('');
  const [qty, setQty] = useState('1');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/tools-equipment?activeOnly=1')
      .then((r) => r.json())
      .then((d) => setTools(Array.isArray(d) ? d : []));
  }, []);

  useEffect(() => {
    setGroupId('');
    fetch(`/api/tool-checkouts?groupsOn=${date}`)
      .then((r) => r.json())
      .then((d) => setGroups(Array.isArray(d) ? d : []));
  }, [date]);

  async function issue() {
    setBusy(true);
    setMsg('');
    const res = await fetch('/api/tool-checkouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupId, toolId, quantity: Number(qty) }),
    });
    setBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setMsg(d.error || 'Could not issue.');
      return;
    }
    setToolId('');
    setQty('1');
    onDone();
  }

  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <h3 style={{ marginTop: 0 }}>Issue without a requisition</h3>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} style={{ width: 'auto' }} />
        <select value={groupId} onChange={(e) => setGroupId(e.target.value)} style={{ maxWidth: 320 }}>
          <option value="">{groups.length ? 'Site / unit…' : 'No groups on this date'}</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
        <select value={toolId} onChange={(e) => setToolId(e.target.value)} style={{ maxWidth: 240 }}>
          <option value="">Tool / equipment…</option>
          {tools.map((t) => (
            <option key={t.id} value={t.id}>
              {t.specification ? `${t.name} — ${t.specification}` : t.name}
            </option>
          ))}
        </select>
        <input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} style={{ width: 70 }} />
        <button className="btn btn-primary" type="button" disabled={busy || !groupId || !toolId || !(Number(qty) > 0)} onClick={issue}>
          Issue
        </button>
      </div>
      {msg && <p style={{ color: '#b03434', fontSize: 13, marginBottom: 0 }}>{msg}</p>}
    </div>
  );
}
