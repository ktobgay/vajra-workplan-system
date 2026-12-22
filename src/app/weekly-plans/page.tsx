'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DateField } from '@/components/DateField';
import { toLocalISODate } from '@/lib/format';
import { formatDay } from '@/lib/weeklyPlanShared';

type Plan = {
  id: string;
  weekStart: string;
  weekEnd: string;
  title: string | null;
  status: 'DRAFT' | 'PUBLISHED';
  itemCount: number;
  myItemCount: number;
  completed: number;
};

/** Next Monday (today if it is Monday). */
function nextMonday(): string {
  const d = new Date();
  const add = (8 - d.getDay()) % 7;
  d.setDate(d.getDate() + add);
  return toLocalISODate(d);
}

function plusDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return toLocalISODate(d);
}

export default function WeeklyPlansPage() {
  const router = useRouter();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [weekStart, setWeekStart] = useState(nextMonday());
  const [weekEnd, setWeekEnd] = useState(plusDays(nextMonday(), 6));
  const [title, setTitle] = useState('');
  const [carryFromId, setCarryFromId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/weekly-plans')
      .then((r) => r.json())
      .then((d) => {
        setPlans(Array.isArray(d?.plans) ? d.plans : []);
        setCanManage(!!d?.canManage);
      })
      .finally(() => setLoading(false));
  }, []);

  async function create() {
    setBusy(true);
    setError('');
    const res = await fetch('/api/weekly-plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekStart, weekEnd, title, carryFromId }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(d.error || 'Could not make the plan.');
      return;
    }
    router.push(`/weekly-plans/${d.id}`);
  }

  return (
    <div>
      <div className="top-actions">
        <div>
          <h1>Weekly Plan</h1>
          <p className="meta" style={{ margin: '4px 0 0' }}>
            The Project Coordinator plans the week&apos;s work items and sends them to the sections. Each section picks the unit, plans the
            workers and reports progress back. Daily Work Plans pick their work items from here.
          </p>
        </div>
        {canManage && (
          <button type="button" className="btn btn-primary" onClick={() => setShowNew((v) => !v)}>
            + New Weekly Plan
          </button>
        )}
      </div>

      {showNew && canManage && (
        <div className="card">
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>First day</label>
              <DateField
                value={weekStart}
                onChange={(v) => {
                  setWeekStart(v);
                  if (v) setWeekEnd(plusDays(v, 6));
                }}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Last day</label>
              <DateField value={weekEnd} min={weekStart} onChange={setWeekEnd} />
            </div>
            <div className="field" style={{ marginBottom: 0, flex: '1 1 220px' }}>
              <label>Title (optional)</label>
              <input value={title} placeholder="e.g. Week 1, December" onChange={(e) => setTitle(e.target.value)} />
            </div>
            {plans.length > 0 && (
              <div className="field" style={{ marginBottom: 0, flex: '1 1 260px' }}>
                <label>Bring over unfinished items from</label>
                <select value={carryFromId} onChange={(e) => setCarryFromId(e.target.value)}>
                  <option value="">— Start empty —</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {formatDay(p.weekStart)} – {formatDay(p.weekEnd)}
                      {p.title ? ` · ${p.title}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button type="button" className="btn btn-primary" disabled={!weekStart || !weekEnd || busy} onClick={create}>
              {busy ? 'Making…' : 'Make plan'}
            </button>
          </div>
          {error && <p style={{ color: '#b03434', fontSize: 13 }}>{error}</p>}
        </div>
      )}

      {loading && <p>Loading…</p>}
      {!loading && plans.length === 0 && (
        <div className="card">{canManage ? 'No weekly plans yet. Click "New Weekly Plan" to plan a week.' : 'No weekly plans have been sent to the sections yet.'}</div>
      )}

      {plans.map((p) => (
        <Link key={p.id} href={`/weekly-plans/${p.id}`} className="card" style={{ display: 'block' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <strong>
                {formatDay(p.weekStart)} – {formatDay(p.weekEnd)}
              </strong>
              {p.title ? ` · ${p.title}` : ''}
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
                {p.itemCount} work item{p.itemCount === 1 ? '' : 's'} · {p.completed} completed
                {!canManage ? ` · ${p.myItemCount} for your sections` : ''}
              </div>
            </div>
            <span className={`tag ${p.status === 'PUBLISHED' ? 'tag-published' : 'tag-draft'}`}>{p.status === 'PUBLISHED' ? 'SENT' : 'DRAFT'}</span>
          </div>
        </Link>
      ))}
    </div>
  );
}
