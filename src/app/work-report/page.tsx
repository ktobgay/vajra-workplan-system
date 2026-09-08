'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

type Dist = {
  id: string;
  projectName: string;
  distributionDate: string;
  status: 'DRAFT' | 'PUBLISHED';
  compiledBy: { name: string } | null;
};

// Same list as /work-distributions (a Work Report is just a different view
// of the same WorkDistribution row — the day's expenditure sections and
// export, not the dispatch roster) — see work-report/[id]/page.tsx.
export default function WorkReportListPage() {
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
          <h1>Work Report</h1>
        </div>
      </div>
      <p style={{ color: 'var(--text-muted)', fontSize: 13.5 }}>
        Daily Work Report export, General &amp; Administrative Costs, Inventory Expense, and Capital Expenditure —
        one per day, paired with that day's Work Distribution roster.
      </p>

      {loading && <p>Loading…</p>}
      {!loading && rows.length === 0 && (
        <div className="card">No reports yet — open a new Work Plan to create today's.</div>
      )}

      {rows.map((r) => (
        <Link key={r.id} href={`/work-report/${r.id}`} className="card" style={{ display: 'block' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <strong>{r.projectName}</strong> —{' '}
              {new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(
                new Date(r.distributionDate)
              )}
              {r.compiledBy && (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>Compiled by: {r.compiledBy.name}</div>
              )}
            </div>
            <span className={`tag ${r.status === 'PUBLISHED' ? 'tag-published' : 'tag-draft'}`}>{r.status}</span>
          </div>
        </Link>
      ))}
    </div>
  );
}
