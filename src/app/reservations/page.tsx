'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, Check, X } from 'lucide-react';
import { toLocalISODate } from '@/lib/format';
import UnassignedWorkers from '@/components/UnassignedWorkers';

type Node = { id: string; name: string; type?: string };
type WorkerOpt = { id: string; name: string; designation: string; onLongLeave: boolean; active: boolean; reservedFor?: string | null };
type Reservation = {
  id: string;
  date: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  note: string | null;
  decidedByName: string | null;
  worker: { id: string; name: string; designation: string };
  forOrgNode: { id: string; name: string };
  requestedBy: { id: string; name: string };
  ownerNames: string[];
  canDecide: boolean;
  canCancel: boolean;
};

const fmtDay = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));

function datesBetween(from: string, to: string): string[] {
  if (!from) return [];
  const out: string[] = [];
  const start = new Date(from + 'T00:00:00Z');
  const end = new Date((to || from) + 'T00:00:00Z');
  for (let d = start; d <= end && out.length < 31; d = new Date(d.getTime() + 86400000)) out.push(d.toISOString().slice(0, 10));
  return out;
}

export default function ReservationsPage() {
  const today = toLocalISODate(new Date());
  const tomorrow = toLocalISODate(new Date(Date.now() + 86400000));

  const [myNodes, setMyNodes] = useState<Node[]>([]);
  const [rows, setRows] = useState<Reservation[]>([]);
  const [workers, setWorkers] = useState<WorkerOpt[]>([]);
  const [from, setFrom] = useState(tomorrow);
  const [to, setTo] = useState(tomorrow);
  const [forNode, setForNode] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch(`/api/reservations?from=${today}`);
    if (r.ok) setRows(await r.json());
  }, [today]);

  useEffect(() => {
    load();
    fetch('/api/org/my-nodes')
      .then((r) => r.json())
      .then((d: Node[]) => {
        const list = Array.isArray(d) ? d : [];
        setMyNodes(list);
        if (list.length === 1) setForNode(list[0].id);
      });
  }, [load]);

  useEffect(() => {
    if (!from) return;
    fetch(`/api/workers?activeOnly=1&date=${from}`)
      .then((r) => r.json())
      .then((d) => setWorkers(Array.isArray(d) ? d.filter((w: WorkerOpt) => !w.onLongLeave) : []));
  }, [from]);

  const dates = datesBetween(from, to);
  const filteredWorkers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workers.filter((w) => !q || `${w.name} ${w.designation}`.toLowerCase().includes(q));
  }, [workers, search]);

  async function act(url: string, method: string, body?: any) {
    setError('');
    const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(d.error || 'Something went wrong.');
      return null;
    }
    await load();
    return d;
  }

  async function submit() {
    setSaving(true);
    setMessage('');
    const d = await act('/api/reservations', 'POST', { workerIds: Array.from(picked), dates, forOrgNodeId: forNode, note });
    setSaving(false);
    if (d) {
      const parts = [];
      if (d.confirmed) parts.push(`${d.confirmed} booked`);
      if (d.pending) parts.push(`${d.pending} sent to the worker's unit head for approval`);
      setMessage(parts.join(' · ') || 'Done.');
      setPicked(new Set());
      setNote('');
    }
  }

  const waiting = rows.filter((r) => r.canDecide);
  const byDate = rows.reduce<Record<string, Reservation[]>>((acc, r) => {
    const k = r.date.slice(0, 10);
    (acc[k] ||= []).push(r);
    return acc;
  }, {});

  return (
    <div>
      <div className="top-actions">
        <div>
          <h1>Worker Reservations</h1>
          <p className="meta" style={{ margin: 0 }}>
            Book workers for coming days. Your own unit&apos;s workers are booked straight away; another unit&apos;s workers need
            their head to accept.
          </p>
        </div>
      </div>

      {error && (
        <div className="card" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
          {error}
        </div>
      )}

      {waiting.length > 0 && (
        <div className="card" style={{ borderColor: 'rgba(199,147,65,0.5)' }}>
          <h3>Requests waiting for your answer</h3>
          <table className="plan-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Worker</th>
                <th>Requested for</th>
                <th>By</th>
                <th>Note</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {waiting.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(r.date)}</td>
                  <td>
                    {r.worker.name} <span className="meta">· {r.worker.designation}</span>
                  </td>
                  <td>{r.forOrgNode.name}</td>
                  <td>{r.requestedBy.name}</td>
                  <td>{r.note || '—'}</td>
                  <td>
                    <span style={{ display: 'flex', gap: 6 }}>
                      <button className="btn btn-primary" type="button" onClick={() => act(`/api/reservations/${r.id}`, 'PATCH', { decision: 'accept' })}>
                        <Check size={15} aria-hidden="true" /> Accept
                      </button>
                      <button className="btn btn-secondary" type="button" onClick={() => act(`/api/reservations/${r.id}`, 'PATCH', { decision: 'reject' })}>
                        <X size={15} aria-hidden="true" /> Reject
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {myNodes.length > 0 && (
        <div className="card">
          <h3>Reserve workers</h3>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>From</label>
              <input
                type="date"
                min={today}
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  if (!to || to < e.target.value) setTo(e.target.value);
                }}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>To</label>
              <input type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0, flex: '1 1 240px' }}>
              <label>For my unit</label>
              <select value={forNode} onChange={(e) => setForNode(e.target.value)}>
                <option value="">Select unit…</option>
                {myNodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="field" style={{ marginTop: 14 }}>
            <label>
              Workers {picked.size > 0 && <span style={{ color: 'var(--color-primary-green)' }}>· {picked.size} selected</span>}
            </label>
            <input placeholder="Search by name or designation…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <div className="reserve-list">
              {filteredWorkers.map((w) => (
                <label key={w.id} className={`dup-item ${w.reservedFor ? 'is-taken' : ''}`}>
                  <input
                    type="checkbox"
                    disabled={!!w.reservedFor}
                    checked={picked.has(w.id)}
                    onChange={(e) => {
                      const next = new Set(picked);
                      if (e.target.checked) next.add(w.id);
                      else next.delete(w.id);
                      setPicked(next);
                    }}
                  />
                  <span>
                    <strong>{w.name}</strong> <span className="meta">· {w.designation}</span>
                    {w.reservedFor && <span className="meta"> · reserved for {w.reservedFor} on {fmtDay(from)}</span>}
                  </span>
                </label>
              ))}
              {filteredWorkers.length === 0 && <p className="meta">No worker matches.</p>}
            </div>
          </div>

          <div className="field">
            <label>Note (optional)</label>
            <input placeholder="What is the work?" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>

          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="btn btn-primary" type="button" disabled={saving || picked.size === 0 || !forNode || dates.length === 0} onClick={submit}>
              <CalendarClock size={16} aria-hidden="true" />
              {saving ? 'Reserving…' : `Reserve ${picked.size || ''} worker${picked.size === 1 ? '' : 's'} for ${dates.length} day${dates.length === 1 ? '' : 's'}`}
            </button>
            {message && <span style={{ color: 'var(--color-primary-green)', fontWeight: 600 }}>{message}</span>}
          </div>
        </div>
      )}

      {myNodes.length > 0 && <UnassignedWorkers date={from || tomorrow} refreshKey={rows} />}

      <div className="section-heading">Upcoming reservations</div>
      {Object.keys(byDate).length === 0 && <div className="card meta">No reservations from today on.</div>}
      {Object.entries(byDate).map(([day, list]) => (
        <div className="card" key={day}>
          <h3>{fmtDay(day)}</h3>
          <div className="table-scroll">
            <table className="plan-table">
              <thead>
                <tr>
                  <th>Worker</th>
                  <th>Their unit</th>
                  <th>Reserved for</th>
                  <th>By</th>
                  <th>Note</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td>
                      {r.worker.name} <span className="meta">· {r.worker.designation}</span>
                    </td>
                    <td>{r.ownerNames.join(', ') || 'Shared'}</td>
                    <td>{r.forOrgNode.name}</td>
                    <td>{r.requestedBy.name}</td>
                    <td>{r.note || '—'}</td>
                    <td>
                      <span className={`tag ${r.status === 'ACCEPTED' ? 'tag-published' : r.status === 'PENDING' ? 'tag-draft' : 'tag-rejected'}`}>
                        {r.status === 'ACCEPTED' ? 'Booked' : r.status === 'PENDING' ? 'Awaiting approval' : 'Rejected'}
                      </span>
                      {r.decidedByName && r.status !== 'PENDING' && <div className="meta">by {r.decidedByName}</div>}
                    </td>
                    <td>
                      {r.canCancel && (
                        <button
                          className="icon-btn"
                          type="button"
                          title="Cancel reservation"
                          onClick={() => confirm('Cancel this reservation?') && act(`/api/reservations/${r.id}`, 'DELETE')}
                        >
                          ×
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
