'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

type Plan = {
  id: string;
  projectName: string;
  meetingDate: string;
  status: 'DRAFT' | 'PUBLISHED';
  sods: { user: { name: string } }[];
  _count: { entries: number; attendees: number };
};

export default function WorkPlansListPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/work-plans')
      .then((r) => r.json())
      .then((data) => setPlans(Array.isArray(data) ? data : []))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <div className="top-actions" style={{ justifyContent: 'flex-end' }}>
        <Link href="/work-plans/new" className="btn btn-primary">
          + New Work Plan
        </Link>
      </div>

      {loading && <p>Loading…</p>}
      {!loading && plans.length === 0 && (
        <div className="card">No work plans yet. Click "New Work Plan" to open today's.</div>
      )}

      {plans.map((p) => (
        <Link key={p.id} href={`/work-plans/${p.id}`} className="card" style={{ display: 'block' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <strong>{p.projectName}</strong> —{' '}
              {new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(
                new Date(p.meetingDate)
              )}
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
                {p._count.attendees} attendees · {p._count.entries} agenda entries
                {p.sods.length > 0 ? ` · SOD: ${p.sods.map((s) => s.user.name).join(', ')}` : ''}
              </div>
            </div>
            <span className={`tag ${p.status === 'PUBLISHED' ? 'tag-published' : 'tag-draft'}`}>{p.status}</span>
          </div>
        </Link>
      ))}
    </div>
  );
}
