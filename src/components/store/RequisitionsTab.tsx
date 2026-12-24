'use client';

import { useMemo, useState } from 'react';
import { issuedQuantity, requisitionStatus, usedQuantity, type ToolRequisitionQty, type ToolRequisitionStatus } from '@/lib/toolRequisition';
import { availableOf } from '@/lib/storeStock';
import { Chips, DeleteButton, ErrorCard, deleteRequisitionLines, fmtLongDate, qty, type StoreItem } from './shared';

export type RequisitionRow = ToolRequisitionQty & {
  id: string;
  tool: { id: string; code: string | null; name: string; specification?: string | null; quantity: number | null; unit: string | null };
  // The work item it was requested for, if the requester picked one.
  entryItem?: { text: string } | null;
  group: {
    id: string;
    siteLocation: string;
    orgNode: { id: string; name: string };
    workDistribution: { id: string; distributionDate: string };
  };
};

type Filter = 'OPEN' | ToolRequisitionStatus | 'ALL';
const STATUS_ORDER: Record<ToolRequisitionStatus, number> = { REQUESTED: 0, ISSUED: 1, RETURNED: 2 };
const STATUS_TAG: Record<ToolRequisitionStatus, { label: string; cls: string }> = {
  REQUESTED: { label: 'Awaiting issue', cls: 'tag tag-draft' },
  ISSUED: { label: 'Issued', cls: 'tag tag-published' },
  RETURNED: { label: 'Returned', cls: 'tag' },
};

export function RequisitionsTab({
  rows,
  items,
  reload,
  canDelete,
}: {
  rows: RequisitionRow[];
  items: StoreItem[];
  reload: () => Promise<void>;
  canDelete?: boolean;
}) {
  const [filter, setFilter] = useState<Filter>('OPEN');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [busyGroup, setBusyGroup] = useState('');

  const itemById = useMemo(() => new Map(items.map((t) => [t.id, t])), [items]);
  const counts = useMemo(() => {
    const c = { OPEN: 0, REQUESTED: 0, ISSUED: 0, RETURNED: 0, ALL: rows.length };
    for (const r of rows) {
      const s = requisitionStatus(r);
      c[s]++;
      if (s !== 'RETURNED') c.OPEN++;
    }
    return c;
  }, [rows]);

  const days = useMemo(() => {
    const q = search.trim().toLowerCase();
    const visible = rows.filter((r) => {
      const s = requisitionStatus(r);
      if (filter === 'OPEN' ? s === 'RETURNED' : filter !== 'ALL' && s !== filter) return false;
      if (!q) return true;
      return [r.tool.code, r.tool.name, r.tool.specification, r.group.siteLocation, r.group.orgNode.name].some((v) => v?.toLowerCase().includes(q));
    });
    const byDay = new Map<string, Map<string, RequisitionRow[]>>();
    for (const r of visible) {
      const day = r.group.workDistribution.distributionDate.slice(0, 10);
      if (!byDay.has(day)) byDay.set(day, new Map());
      const g = byDay.get(day)!;
      if (!g.has(r.group.id)) g.set(r.group.id, []);
      g.get(r.group.id)!.push(r);
    }
    return [...byDay.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([day, groups]) => ({
        day,
        groups: [...groups.values()].map((list) => list.sort((a, b) => STATUS_ORDER[requisitionStatus(a)] - STATUS_ORDER[requisitionStatus(b)])),
      }));
  }, [rows, filter, search]);

  async function patch(row: RequisitionRow, body: Record<string, number | null>) {
    const res = await fetch(`/api/work-distributions/${row.group.workDistribution.id}/groups/${row.group.id}/tools/${row.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      return `${row.tool.name}: ${d.error || 'Something went wrong.'}`;
    }
    return '';
  }

  async function patchOne(row: RequisitionRow, body: Record<string, number | null>) {
    setError('');
    const e = await patch(row, body);
    if (e) setError(e);
    await reload();
  }

  async function remove(list: RequisitionRow[]) {
    setError('');
    const site = list[0].group.siteLocation || 'this site';
    const e = await deleteRequisitionLines(
      list.map((r) => r.id),
      list.length === 1 ? `${list[0].tool.name} for ${site}` : `${site} (${list[0].group.orgNode.name})`
    );
    if (e === 'cancelled') return;
    if (e) setError(e);
    await reload();
  }

  async function issueAll(groupId: string, list: RequisitionRow[]) {
    setBusyGroup(groupId);
    setError('');
    const errors: string[] = [];
    for (const r of list.filter((x) => requisitionStatus(x) === 'REQUESTED')) {
      const e = await patch(r, { quantityIssued: r.quantityRequested });
      if (e) errors.push(e);
    }
    setBusyGroup('');
    if (errors.length) setError(errors.join(' · '));
    await reload();
  }

  return (
    <div>
      <div className="store-toolbar">
        <Chips<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { key: 'OPEN', label: 'Open', count: counts.OPEN },
            { key: 'REQUESTED', label: 'Awaiting issue', count: counts.REQUESTED },
            { key: 'ISSUED', label: 'Awaiting return', count: counts.ISSUED },
            { key: 'RETURNED', label: 'Returned', count: counts.RETURNED },
            { key: 'ALL', label: 'All', count: counts.ALL },
          ]}
        />
        <input type="search" placeholder="Search item, code, site or unit…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ErrorCard msg={error} />

      {days.length === 0 && <div className="card meta">{filter === 'OPEN' ? 'Nothing open — every requisition is closed.' : 'No requisitions match.'}</div>}

      {days.map(({ day, groups }, di) => {
        const waiting = groups.flat().filter((r) => requisitionStatus(r) === 'REQUESTED').length;
        return (
          <details key={day} className="store-day" open={di < 3 || waiting > 0}>
            <summary>
              {fmtLongDate(day)}
              <span className="meta" style={{ fontWeight: 500 }}>
                {groups.length} site{groups.length === 1 ? '' : 's'} · {groups.flat().length} item{groups.flat().length === 1 ? '' : 's'}
              </span>
              {waiting > 0 && <span className="tag tag-draft">{waiting} awaiting issue</span>}
            </summary>
            {groups.map((list) => {
              const g = list[0].group;
              const pending = list.filter((r) => requisitionStatus(r) === 'REQUESTED').length;
              return (
                <div key={g.id} className="store-group-card">
                  <div className="store-group-head">
                    <h4>{g.siteLocation || 'No site'}</h4>
                    <span className="meta">{g.orgNode.name}</span>
                    <span style={{ flex: 1 }} />
                    {pending > 0 && (
                      <button className="btn btn-primary" type="button" disabled={busyGroup === g.id} onClick={() => issueAll(g.id, list)}>
                        {busyGroup === g.id ? 'Issuing…' : `Issue all requested (${pending})`}
                      </button>
                    )}
                    {canDelete && (
                      <DeleteButton
                        label={list.length === 1 ? 'Delete' : `Delete all (${list.length})`}
                        title="Delete every item listed for this site"
                        onClick={() => remove(list)}
                      />
                    )}
                  </div>
                  <div className="table-scroll">
                    <table className="plan-table">
                      <thead>
                        <tr>
                          <th style={{ width: 40 }}>Sl</th>
                          <th>Code</th>
                          <th>Item</th>
                          <th>Status</th>
                          <th>Requested</th>
                          <th>In stock</th>
                          <th>Issued</th>
                          <th>Returned</th>
                          <th>Used</th>
                          {canDelete && <th style={{ width: 40 }} />}
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((r, i) => (
                          <RowView key={r.id} row={r} slNo={i + 1} item={itemById.get(r.tool.id)} onPatch={(b) => patchOne(r, b)} onDelete={canDelete ? () => remove([r]) : undefined} />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </details>
        );
      })}
    </div>
  );
}

function RowView({
  row,
  slNo,
  item,
  onPatch,
  onDelete,
}: {
  row: RequisitionRow;
  slNo: number;
  item?: StoreItem;
  onPatch: (b: Record<string, number | null>) => void;
  onDelete?: () => void;
}) {
  const status = requisitionStatus(row);
  const issued = issuedQuantity(row);
  const unit = row.tool.unit;
  const [issueQty, setIssueQty] = useState(String(row.quantityRequested));
  const [returnQty, setReturnQty] = useState('0');
  const linkBtn = { background: 'none', border: 'none', padding: 0, color: 'var(--text-muted)', textDecoration: 'underline', cursor: 'pointer', fontSize: 12.5 };
  // This row's own claim is already inside checkedOutCount, so add it back for "can I issue it?".
  const avail = item ? availableOf(item) : null;
  const availForThis = avail == null ? null : avail + (status === 'REQUESTED' ? row.quantityRequested : 0);

  return (
    <tr style={{ opacity: status === 'RETURNED' ? 0.65 : 1 }}>
      <td>{slNo}</td>
      <td className="meta" style={{ whiteSpace: 'nowrap' }}>{row.tool.code ?? '—'}</td>
      <td>
        {row.tool.name}
        {row.tool.specification && <div className="meta">{row.tool.specification}</div>}
        {row.entryItem && <div className="meta">For: {row.entryItem.text}</div>}
      </td>
      <td>
        <span className={STATUS_TAG[status].cls}>{STATUS_TAG[status].label}</span>
      </td>
      <td>{qty(row.quantityRequested, unit)}</td>
      <td>
        {status !== 'REQUESTED' || availForThis == null ? (
          <span className="meta">—</span>
        ) : (
          <span style={{ color: availForThis < row.quantityRequested ? 'var(--danger)' : undefined, fontWeight: availForThis < row.quantityRequested ? 700 : undefined }}>
            {qty(availForThis, unit)}
          </span>
        )}
      </td>
      <td>
        {status === 'REQUESTED' ? (
          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <input type="number" min={0} max={row.quantityRequested} value={issueQty} onChange={(e) => setIssueQty(e.target.value)} style={{ width: 64 }} title="Quantity actually issued — can be less than requested" />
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
            <span>{qty(issued, unit)}</span>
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
            <input type="number" min={0} max={issued ?? undefined} value={returnQty} onChange={(e) => setReturnQty(e.target.value)} style={{ width: 64 }} title="Quantity returned unused" />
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
            <span>{qty(row.quantityReturned, unit)}</span>
            <button type="button" style={linkBtn} onClick={() => onPatch({ quantityReturned: null })}>
              Reopen
            </button>
          </span>
        )}
      </td>
      <td>{status === 'REQUESTED' ? <span className="meta">—</span> : <strong>{qty(usedQuantity(row), unit)}</strong>}</td>
      {onDelete && (
        <td>
          <DeleteButton onClick={onDelete} title="Delete this requisition" />
        </td>
      )}
    </tr>
  );
}
