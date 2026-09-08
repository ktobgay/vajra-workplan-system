'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

type Dist = {
  id: string;
  projectName: string;
  distributionDate: string;
  status: 'DRAFT' | 'PUBLISHED';
  compiledBy: { name: string } | null;
  _count: { groups: number };
};

export default function WorkDistributionListPage() {
  const [rows, setRows] = useState<Dist[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/work-distributions')
      .then((r) => r.json())
      .then((data) => setRows(Array.isArray(data) ? data : []))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <div className="top-actions">
        <div>
          <h1>Work Distribution</h1>
        </div>
      </div>

      {loading && <p>Loading…</p>}
      {!loading && rows.length === 0 && (
        <div className="card">No rosters yet — open a new Work Plan to create today's.</div>
      )}

      {rows.map((r) => (
        <Link key={r.id} href={`/work-distributions/${r.id}`} className="card" style={{ display: 'block' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <strong>{r.projectName}</strong> —{' '}
              {new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(
                new Date(r.distributionDate)
              )}
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
                {r._count.groups} group{r._count.groups === 1 ? '' : 's'}
                {r.compiledBy ? ` · Compiled by: ${r.compiledBy.name}` : ''}
              </div>
            </div>
            <span className={`tag ${r.status === 'PUBLISHED' ? 'tag-published' : 'tag-draft'}`}>{r.status}</span>
          </div>
        </Link>
      ))}
    </div>
  );
}
