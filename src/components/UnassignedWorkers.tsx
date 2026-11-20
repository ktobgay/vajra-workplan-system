'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, UserX } from 'lucide-react';

type Data = {
  total: number;
  assigned: number;
  away: number;
  unassigned: number;
  groups: { nodeId: string; nodeName: string; total: number; workers: { id: string; name: string; designation: string; reservedFor: string | null }[] }[];
};

// "Who under me isn't placed yet?" — for one day: every worker of the units
// this person heads who is present but not in any Work Distribution group.
export default function UnassignedWorkers({ date, refreshKey, defaultOpen = false }: { date: string; refreshKey?: unknown; defaultOpen?: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [open, setOpen] = useState(defaultOpen);

  useEffect(() => {
    if (!date) return;
    fetch(`/api/workers/unassigned?date=${date}`)
      .then((r) => (r.ok ? r.json() : null))
      .then(setData)
      .catch(() => setData(null));
  }, [date, refreshKey]);

  if (!data || data.total === 0) return null;

  return (
    <div className="card unassigned-card">
      <button type="button" className="unassigned-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className={`unassigned-badge ${data.unassigned === 0 ? 'is-done' : ''}`}>
          <UserX size={16} aria-hidden="true" />
          {data.unassigned}
        </span>
        <span style={{ flex: 1, textAlign: 'left' }}>
          <strong>{data.unassigned === 0 ? 'Every worker under you is placed' : `${data.unassigned} unassigned worker${data.unassigned === 1 ? '' : 's'} under you`}</strong>
          <span className="meta" style={{ display: 'block' }}>
            {data.total} workers · {data.assigned} assigned · {data.away} on leave/absent · {data.unassigned} unassigned
          </span>
        </span>
        <ChevronDown size={18} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.25s var(--ease)' }} aria-hidden="true" />
      </button>
      {open && data.unassigned > 0 && (
        <div className="unassigned-body">
          {data.groups
            .filter((g) => g.workers.length > 0)
            .map((g) => (
              <div key={g.nodeId} className="unassigned-group">
                <div className="unassigned-group-head">
                  {g.nodeName} <span className="meta">· {g.workers.length} of {g.total} free</span>
                </div>
                <div className="unassigned-chips">
                  {g.workers.map((w) => (
                    <span key={w.id} className="unassigned-chip" title={w.reservedFor ? `Reserved for ${w.reservedFor}` : undefined}>
                      {w.name}
                      <span className="meta"> · {w.designation}</span>
                      {w.reservedFor && <span className="tag tag-draft" style={{ marginLeft: 6 }}>Reserved: {w.reservedFor}</span>}
                    </span>
                  ))}
                </div>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
