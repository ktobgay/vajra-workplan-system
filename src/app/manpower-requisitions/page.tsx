'use client';

import { useEffect, useState, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { Combobox } from '@/components/Combobox';
import { CalendarDatePicker } from '@/components/CalendarDatePicker';

type WorkerRow = {
  id: string;
  name: string;
  designation: string;
  nationality: 'NATIONAL' | 'FOREIGN_WORKER';
  onLongLeave: boolean;
  unavailable?: boolean;
};

type Fulfillment = { id: string; worker: { id: string; name: string; designation: string } };

type Requisition = {
  id: string;
  quantity: number;
  manpowerLabel: string;
  // Set for a driver & vehicle requested from Mechanical — fulfilled by
  // assigning it as the requesting group's Driver & Vehicle, not by
  // dispatching workers. requestingGroupDriver is whatever that group has now.
  driverVehicleId: string | null;
  purpose: string | null;
  targetOrgNode: { id: string; name: string };
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  fulfillments: Fulfillment[];
  // Live count of workers with this designation actually in the requesting
  // unit's Work Distribution group today — not just fulfillments.length (see
  // GET /api/manpower-requisitions). Use this for "is the need actually
  // met," fulfillments for "who was dispatched through this flow specifically
  // (and can be undone)."
  fulfilledCount: number;
  sectionEntry: {
    id: string;
    orgNodeId: string | null;
    orgNode: { id: string; name: string } | null;
    displayTopic: string;
    workPlan: { id: string; meetingDate: string; status: 'DRAFT' | 'PUBLISHED' } | null;
  };
};

function formatDate(d: string) {
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(d));
}

function status(r: Requisition) {
  if (r.driverVehicleId) return r.fulfilledCount > 0 ? { label: 'Assigned', done: true } : { label: 'Pending', done: false };
  const fulfilled = r.fulfilledCount;
  if (fulfilled === 0) return { label: 'Pending', done: false };
  if (fulfilled < r.quantity) return { label: `Partially fulfilled (${fulfilled}/${r.quantity})`, done: false };
  return { label: `Fulfilled (${fulfilled}/${r.quantity})`, done: true };
}

// Each requisition's Agenda 2 entry belongs to exactly one Work Plan/Work
// Distribution day — grouping by that date is the natural "segregate by
// work distribution" split once there are many days' worth of requisitions
// mixed together in one flat list.
function groupByDate(rows: Requisition[]): { date: string; rows: Requisition[] }[] {
  const map = new Map<string, Requisition[]>();
  for (const r of rows) {
    const key = r.sectionEntry.workPlan?.meetingDate || '';
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(r);
  }
  return Array.from(map.entries())
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([date, rows]) => ({ date, rows }));
}

export default function ManpowerRequisitionsPage() {
  const { data: session } = useSession();
  const userId = (session?.user as any)?.id;
  const role = (session?.user as any)?.role;

  const [rows, setRows] = useState<Requisition[] | null>(null);
  const [myNodeIds, setMyNodeIds] = useState<Set<string>>(new Set());
  // Which nodes the current user may actually *act* on (fulfill/cancel) —
  // deliberately narrower than myNodeIds for Admin: Admin can see every
  // unit's requisitions (myNodeIds, for oversight) but can only act on ones
  // for a unit they actually head, same as any other head. Director keeps
  // full company-wide action rights on both.
  const [actionableNodeIds, setActionableNodeIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  // Admin's myNodeIds is every unit company-wide (the oversight bypass) — with
  // no way to narrow that down, Admin's own incoming/outgoing get buried
  // among every other unit's. actionableNodeIds (no bypass) doubles as "my
  // unit(s), strictly" for this toggle. Meaningless for Director (who has the
  // same bypass on both sets), so only shown for Admin.
  const [scopeFilter, setScopeFilter] = useState<'all' | 'mine'>('all');

  const load = useCallback(async () => {
    const [reqRes, nodesRes, actionableRes] = await Promise.all([
      fetch('/api/manpower-requisitions'),
      fetch('/api/org/my-nodes'),
      fetch('/api/org/my-requisition-nodes'),
    ]);
    if (!reqRes.ok) {
      const d = await reqRes.json().catch(() => ({}));
      setError(d.error || 'Failed to load requisitions.');
      setRows([]);
      return;
    }
    setError('');
    setRows(await reqRes.json());
    const nodes = await nodesRes.json().catch(() => []);
    setMyNodeIds(new Set((Array.isArray(nodes) ? nodes : []).map((n: any) => n.id)));
    const actionableIds = await actionableRes.json().catch(() => []);
    setActionableNodeIds(new Set(Array.isArray(actionableIds) ? actionableIds : []));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (rows === null) return <p>Loading…</p>;

  const canActFor = (orgNodeId: string) => role === 'DIRECTOR' || actionableNodeIds.has(orgNodeId);

  // Plain 'YYYY-MM-DD' — the raw meetingDate is always a genuinely
  // UTC-midnight-anchored timestamp (parsed server-side from a plain date
  // string), so slicing the first 10 characters is a safe, timezone-free way
  // to get its calendar date, matching the plain-date values
  // CalendarDatePicker itself works in.
  const availableDates = new Set(
    rows.map((r) => r.sectionEntry.workPlan?.meetingDate?.slice(0, 10)).filter((d): d is string => !!d)
  );

  const dateFiltered = dateFilter ? rows.filter((r) => r.sectionEntry.workPlan?.meetingDate?.slice(0, 10) === dateFilter) : rows;
  const scopeNodeIds = role === 'ADMIN' && scopeFilter === 'mine' ? actionableNodeIds : myNodeIds;
  const incoming = dateFiltered.filter((r) => scopeNodeIds.has(r.targetOrgNode.id));
  const outgoing = dateFiltered.filter((r) => r.sectionEntry.orgNodeId && scopeNodeIds.has(r.sectionEntry.orgNodeId));

  return (
    <div>
      <h1>Manpower Requisitions</h1>

      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
        {availableDates.size > 1 && (
          <div className="field" style={{ maxWidth: 240 }}>
            <label>Filter by day</label>
            <CalendarDatePicker value={dateFilter} onChange={setDateFilter} availableDates={availableDates} />
          </div>
        )}
        {role === 'ADMIN' && (
          <div className="field" style={{ maxWidth: 280 }}>
            <label>Show</label>
            <select value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value as 'all' | 'mine')}>
              <option value="all">All units (company-wide oversight)</option>
              <option value="mine">My unit(s) only</option>
            </select>
          </div>
        )}
      </div>

      {error && (
        <div className="card" style={{ borderColor: '#b03434', color: '#b03434' }}>
          {error}
        </div>
      )}

      <div className="section-heading">Requisitions to my unit(s) — fulfill by dispatching workers</div>
      {incoming.length === 0 && (
        <div className="card">
          <p style={{ color: 'var(--text-muted)' }}>None right now.</p>
        </div>
      )}
      {groupByDate(incoming).map(({ date, rows }) => (
        <div className="card" key={date || 'unknown'}>
          <h4 style={{ marginTop: 0 }}>{date ? formatDate(date) : 'Unknown date'}</h4>
          {rows.map((r) =>
            r.driverVehicleId ? (
              <DriverIncomingCard key={r.id} r={r} canAct={canActFor(r.targetOrgNode.id)} onChanged={load} />
            ) : (
              <IncomingCard key={r.id} r={r} canAct={canActFor(r.targetOrgNode.id)} onChanged={load} />
            )
          )}
        </div>
      ))}

      <div className="section-heading">My unit(s)' outgoing requisitions</div>
      {outgoing.length === 0 && (
        <div className="card">
          <p style={{ color: 'var(--text-muted)' }}>None right now.</p>
        </div>
      )}
      {groupByDate(outgoing).map(({ date, rows }) => (
        <div className="card" key={date || 'unknown'}>
          <h4 style={{ marginTop: 0 }}>{date ? formatDate(date) : 'Unknown date'}</h4>
          {rows.map((r) => (
            <OutgoingCard key={r.id} r={r} canCancel={!!r.sectionEntry.orgNodeId && canActFor(r.sectionEntry.orgNodeId)} onChanged={load} />
          ))}
        </div>
      ))}
    </div>
  );
}

function RequisitionHeader({ r }: { r: Requisition }) {
  const s = status(r);
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
      <div>
        <strong>
          {r.manpowerLabel} ({r.quantity})
        </strong>{' '}
        — {r.sectionEntry.displayTopic || 'Untitled entry'}
        <div className="meta">
          {r.sectionEntry.orgNode?.name || 'Unknown unit'} → {r.targetOrgNode.name}
          {r.sectionEntry.workPlan && ` · ${formatDate(r.sectionEntry.workPlan.meetingDate)}`}
          {r.createdBy && ` · Requested by ${r.createdBy.name}`}
        </div>
        {r.purpose && (
          <div className="meta" style={{ fontStyle: 'italic' }}>
            For: {r.purpose}
          </div>
        )}
      </div>
      <span className={`tag ${s.done ? 'tag-published' : 'tag-draft'}`}>{s.label}</span>
    </div>
  );
}

function IncomingCard({ r, canAct, onChanged }: { r: Requisition; canAct: boolean; onChanged: () => void }) {
  const [options, setOptions] = useState<WorkerRow[]>([]);
  // Every worker assigned to any group in this requisition's Work
  // Distribution today, and exactly where — shown up front in the picker
  // instead of only surfacing after a failed dispatch attempt (see
  // GET /api/manpower-requisitions/[id]/fulfill).
  const [workerAssignments, setWorkerAssignments] = useState<Map<string, { siteLocation: string; orgNodeName: string }>>(new Map());
  const [workerId, setWorkerId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = r.sectionEntry.workPlan?.status === 'PUBLISHED';
  const remaining = Math.max(0, r.quantity - r.fulfilledCount);

  useEffect(() => {
    fetch(`/api/workers?orgNodeId=${r.targetOrgNode.id}&activeOnly=1&date=${r.sectionEntry.workPlan?.meetingDate?.slice(0, 10) ?? ''}`)
      .then((res) => res.json())
      .then((d) => setOptions(Array.isArray(d) ? d : []));
    fetch(`/api/manpower-requisitions/${r.id}/fulfill`)
      .then((res) => res.json())
      .then((d) => setWorkerAssignments(new Map(Object.entries(d || {}))));
  }, [r.targetOrgNode.id, r.id]);

  const dispatchedIds = new Set(r.fulfillments.map((f) => f.worker.id));
  const pickable = options.filter((o) => !dispatchedIds.has(o.id) && !o.onLongLeave && !o.unavailable);
  const isAssignedElsewhere = (o: WorkerRow) => workerAssignments.has(o.id);
  const available = pickable.filter((o) => !isAssignedElsewhere(o));
  const assignedElsewhere = pickable.filter(isAssignedElsewhere);

  const optionLabel = (o: WorkerRow) => {
    if (!isAssignedElsewhere(o)) return `${o.name} — ${o.designation}`;
    const at = workerAssignments.get(o.id)!;
    return `${o.name} — ${o.designation} (already at "${at.siteLocation}" — ${at.orgNodeName})`;
  };
  // Same "needed vs other" split as the Work Distribution page's own
  // AddWorkerForm — this requisition is specifically for r.manpowerLabel, so
  // workers of that exact designation are what the dispatching head is
  // actually looking for; everyone else is still pickable, just not the
  // point of this particular dispatch.
  const isNeeded = (o: WorkerRow) => o.designation.trim().toLowerCase() === r.manpowerLabel.trim().toLowerCase();
  const neededWorkers = available.filter(isNeeded);
  const otherWorkers = available.filter((o) => !isNeeded(o));
  const sections = [
    { label: 'Needed for this dispatch', options: neededWorkers },
    { label: neededWorkers.length > 0 ? 'Other workers' : 'All workers', options: otherWorkers },
    { label: 'Already assigned elsewhere today', options: assignedElsewhere },
  ].filter((s) => s.options.length > 0);
  const selected = pickable.find((o) => o.id === workerId);
  const selectedAt = selected ? workerAssignments.get(selected.id) : undefined;

  async function dispatch() {
    if (!workerId) return;
    setBusy(true);
    setError('');
    const res = await fetch(`/api/manpower-requisitions/${r.id}/fulfill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workerId }),
    });
    setBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to dispatch worker.');
      return;
    }
    setWorkerId('');
    onChanged();
  }

  async function undo(workerRowId: string) {
    setBusy(true);
    setError('');
    const res = await fetch(`/api/manpower-requisitions/${r.id}/fulfill/${workerRowId}`, { method: 'DELETE' });
    setBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to undo.');
      return;
    }
    onChanged();
  }

  return (
    <div className="node-block">
      <RequisitionHeader r={r} />
      {r.fulfillments.length > 0 && (
        <ul style={{ margin: '8px 0', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', columnGap: 16, rowGap: 4, listStyle: 'none', padding: 0 }}>
          {r.fulfillments.map((f) => (
            <li key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {f.worker.name} — {f.worker.designation}
              {!locked && canAct && (
                <button type="button" className="icon-btn" title="Undo dispatch" disabled={busy} onClick={() => undo(f.id)}>
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <div style={{ color: '#b03434', fontSize: 12.5, marginBottom: 6 }}>{error}</div>}
      {!canAct || locked ? null : remaining === 0 ? (
        <p className="meta">Fully fulfilled.</p>
      ) : (
        <div className="bullet-input-row" style={{ marginTop: 6, flexWrap: 'wrap' }}>
          <Combobox
            sections={sections}
            value={workerId}
            onSelect={setWorkerId}
            getLabel={optionLabel}
            getSearchText={optionLabel}
            placeholder="Search or select a worker to dispatch…"
            emptyText="No worker matches that search."
          />
          <button
            className="btn btn-primary"
            type="button"
            disabled={!workerId || busy || !!selectedAt}
            title={selectedAt ? `Already assigned to "${selectedAt.siteLocation}" (${selectedAt.orgNodeName}) — remove them there first.` : undefined}
            onClick={dispatch}
          >
            Dispatch
          </button>
          {selectedAt && (
            <span className="meta" style={{ color: '#b03434', padding: '9px 0' }}>
              Already assigned to "{selectedAt.siteLocation}" ({selectedAt.orgNodeName}) today — remove them there first.
            </span>
          )}
          {options.length === 0 && (
            <span className="meta" style={{ padding: '9px 0' }}>
              No workers set up for this unit yet.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function DriverIncomingCard({ r, canAct, onChanged }: { r: Requisition; canAct: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = r.sectionEntry.workPlan?.status === 'PUBLISHED';
  const assigned = r.fulfilledCount > 0;
  const unitName = r.sectionEntry.orgNode?.name || 'the requesting unit';

  async function call(method: 'POST' | 'DELETE') {
    setBusy(true);
    setError('');
    const res = await fetch(`/api/manpower-requisitions/${r.id}/fulfill`, { method });
    setBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Something went wrong.');
      return;
    }
    onChanged();
  }

  return (
    <div className="node-block">
      <RequisitionHeader r={r} />
      {assigned && (
        <p style={{ margin: '8px 0', display: 'flex', alignItems: 'center', gap: 8 }}>
          Assigned as {unitName}&rsquo;s Driver &amp; Vehicle for this site.
          {!locked && canAct && (
            <button type="button" className="icon-btn" title="Un-assign" disabled={busy} onClick={() => call('DELETE')}>
              ×
            </button>
          )}
        </p>
      )}
      {error && <div style={{ color: '#b03434', fontSize: 12.5, marginBottom: 6 }}>{error}</div>}
      {!canAct || locked || assigned ? null : (
        <button className="btn btn-primary" type="button" disabled={busy} onClick={() => call('POST')} style={{ marginTop: 6 }}>
          Assign {r.manpowerLabel}
        </button>
      )}
    </div>
  );
}

function OutgoingCard({ r, canCancel, onChanged }: { r: Requisition; canCancel: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [qty, setQty] = useState(String(r.quantity));
  const [purpose, setPurpose] = useState(r.purpose || '');
  const locked = r.sectionEntry.workPlan?.status === 'PUBLISHED';

  async function save() {
    setBusy(true);
    setError('');
    const res = await fetch(`/api/manpower-requisitions/${r.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ purpose: purpose.trim(), ...(r.driverVehicleId ? {} : { quantity: Math.max(1, parseInt(qty, 10) || 1) }) }),
    });
    setBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Could not save.');
      return;
    }
    setEditing(false);
    onChanged();
  }

  async function cancel() {
    setBusy(true);
    setError('');
    const res = await fetch(`/api/manpower-requisitions/${r.id}`, { method: 'DELETE' });
    setBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to cancel.');
      return;
    }
    onChanged();
  }

  return (
    <div className="node-block">
      <RequisitionHeader r={r} />
      {r.fulfillments.length > 0 && (
        <ul style={{ margin: '8px 0', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', columnGap: 16, rowGap: 4, listStyle: 'none', padding: 0 }}>
          {r.fulfillments.map((f) => (
            <li key={f.id}>
              {f.worker.name} — {f.worker.designation}
            </li>
          ))}
        </ul>
      )}
      {error && <div style={{ color: '#b03434', fontSize: 12.5, marginBottom: 6 }}>{error}</div>}
      {editing && (
        <div className="bullet-input-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
          {!r.driverVehicleId && (
            <input type="number" min={Math.max(1, r.fulfillments.length)} value={qty} onChange={(e) => setQty(e.target.value)} style={{ width: 80 }} aria-label="Quantity" />
          )}
          <input placeholder="What is this for?" value={purpose} onChange={(e) => setPurpose(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
          <button className="btn btn-primary" type="button" disabled={busy || !purpose.trim()} onClick={save}>
            Save
          </button>
          <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </button>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {canCancel && !locked && !editing && (
          <button
            className="btn btn-secondary"
            type="button"
            disabled={busy}
            onClick={() => {
              setQty(String(r.quantity));
              setPurpose(r.purpose || '');
              setEditing(true);
            }}
          >
            Edit requisition
          </button>
        )}
        {canCancel && r.fulfillments.length === 0 && !(r.driverVehicleId && r.fulfilledCount > 0) && (
          <button className="btn btn-secondary" type="button" disabled={busy} onClick={cancel}>
            Cancel requisition
          </button>
        )}
      </div>
    </div>
  );
}
