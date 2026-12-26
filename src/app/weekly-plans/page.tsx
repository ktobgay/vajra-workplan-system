'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DateField } from '@/components/DateField';
import { toLocalISODate } from '@/lib/format';
import { formatDay, isoDay } from '@/lib/weeklyPlanShared';

type Plan = {
  id: string;
  weekStart: string;
  weekEnd: string;
  title: string | null;
  status: 'DRAFT' | 'PUBLISHED';
  ownerNodeId: string | null;
  ownerName: string | null;
  canEdit: boolean;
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

/** Monday of the week a date falls in. */
function mondayOf(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return plusDays(iso, -((d.getDay() + 6) % 7));
}

/** Does any day of the plan fall in the Monday–Sunday week starting `monday`? */
const inWeek = (p: Plan, monday: string) => isoDay(p.weekStart) <= plusDays(monday, 6) && isoDay(p.weekEnd) >= monday;

/** The week to open on: this week if it has a plan, else the next planned one, else the last one. */
function firstWeek(plans: Plan[]): string {
  const now = mondayOf(toLocalISODate(new Date()));
  if (plans.some((p) => inWeek(p, now))) return now;
  const starts = plans.map((p) => mondayOf(isoDay(p.weekStart))).sort();
  return starts.find((s) => s > now) ?? starts[starts.length - 1] ?? now;
}

function PlanTag({ status }: { status: Plan['status'] }) {
  return <span className={`tag ${status === 'PUBLISHED' ? 'tag-published' : 'tag-draft'}`}>{status === 'PUBLISHED' ? 'SENT' : 'DRAFT'}</span>;
}

export default function WeeklyPlansPage() {
  const router = useRouter();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [mySections, setMySections] = useState<{ id: string; name: string }[]>([]);
  const [sections, setSections] = useState<{ id: string; name: string }[]>([]);
  const [week, setWeek] = useState(mondayOf(toLocalISODate(new Date()))); // Monday of the week shown
  const [owner, setOwner] = useState(''); // '' = the PC's plan, else a section id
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
        const rows: Plan[] = Array.isArray(d?.plans) ? d.plans : [];
        setPlans(rows);
        setWeek(firstWeek(rows));
        setSections(Array.isArray(d?.sections) ? d.sections : []);
        setCanManage(!!d?.canManage);
        const secs = Array.isArray(d?.mySections) ? d.mySections : [];
        setMySections(secs);
        if (!d?.canManage && secs[0]) setOwner(secs[0].id);
      })
      .finally(() => setLoading(false));
  }, []);

  async function create() {
    setBusy(true);
    setError('');
    const res = await fetch('/api/weekly-plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekStart, weekEnd, title, carryFromId, ownerNodeId: owner || null }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(d.error || 'Could not make the plan.');
      return;
    }
    router.push(`/weekly-plans/${d.id}`);
  }

  const weekLast = plusDays(week, 6);
  const weekPlans = plans.filter((p) => inWeek(p, week));
  const pcPlans = weekPlans.filter((p) => !p.ownerNodeId);
  // Another section's plan shows too when it gives this head work.
  const tiles = [...sections];
  for (const p of weekPlans) {
    if (p.ownerNodeId && !tiles.some((t) => t.id === p.ownerNodeId)) tiles.push({ id: p.ownerNodeId, name: p.ownerName || 'A section' });
  }
  // The plan's own dates, when they are not exactly this Monday–Sunday.
  const offWeek = (p: Plan) => (isoDay(p.weekStart) === week && isoDay(p.weekEnd) === weekLast ? '' : `${formatDay(p.weekStart)} – ${formatDay(p.weekEnd)} · `);

  function startFor(sectionId: string) {
    setOwner(sectionId);
    setCarryFromId('');
    setWeekStart(week);
    setWeekEnd(weekLast);
    setShowNew(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  return (
    <div>
      <div className="top-actions">
        <div />
        {(canManage || mySections.length > 0) && (
          <button type="button" className="btn btn-primary" onClick={() => setShowNew((v) => !v)}>
            + New Weekly Plan
          </button>
        )}
      </div>

      {showNew && (canManage || mySections.length > 0) && (
        <div className="card">
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            {(mySections.length > 1 || (canManage && mySections.length > 0)) && (
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Plan for</label>
                <select
                  value={owner}
                  onChange={(e) => {
                    setOwner(e.target.value);
                    setCarryFromId('');
                  }}
                >
                  {canManage && <option value="">Project Coordinator (all sections)</option>}
                  {mySections.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      {sec.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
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
            {plans.some((p) => p.canEdit && (p.ownerNodeId || '') === owner) && (
              <div className="field" style={{ marginBottom: 0, flex: '1 1 260px' }}>
                <label>Bring over unfinished items from</label>
                <select value={carryFromId} onChange={(e) => setCarryFromId(e.target.value)}>
                  <option value="">— Start empty —</option>
                  {plans.filter((p) => p.canEdit && (p.ownerNodeId || '') === owner).map((p) => (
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
        <div className="card">{canManage || mySections.length > 0 ? 'No weekly plans yet. Click "New Weekly Plan" to plan a week.' : 'No weekly plans have been sent to the sections yet.'}</div>
      )}

      {!loading && plans.length > 0 && (
        <div className="card">
          <div className="wk-week-head">
            <div>
              <strong style={{ fontSize: 16 }}>
                {formatDay(week)} – {formatDay(weekLast)}
              </strong>
              {week === mondayOf(toLocalISODate(new Date())) && <span className="meta"> · this week</span>}
            </div>
            <div className="wk-week-nav">
              <button type="button" className="btn btn-secondary" aria-label="Previous week" title="Previous week" onClick={() => setWeek(plusDays(week, -7))}>
                ‹
              </button>
              <DateField value={week} onChange={(v) => v && setWeek(mondayOf(v))} title="Show the week of this date" />
              <button type="button" className="btn btn-secondary" aria-label="Next week" title="Next week" onClick={() => setWeek(plusDays(week, 7))}>
                ›
              </button>
            </div>
          </div>

          {pcPlans.map((p) => (
            <Link key={p.id} href={`/weekly-plans/${p.id}`} className="wk-pc-row">
              <div>
                <strong>Project Coordinator&apos;s plan</strong>
                {p.title ? ` · ${p.title}` : ''}
                <div className="meta">
                  {offWeek(p)}
                  {p.itemCount} work item{p.itemCount === 1 ? '' : 's'} · {p.completed} completed
                  {!canManage ? ` · ${p.myItemCount} for your sections` : ''}
                </div>
              </div>
              <PlanTag status={p.status} />
            </Link>
          ))}
          {pcPlans.length === 0 && <p className="meta">{canManage ? 'No Project Coordinator plan for this week yet.' : 'The Project Coordinator has not sent a plan for this week.'}</p>}

          {tiles.length > 0 && (
            <>
              <h3 className="wk-tiles-title">Sections</h3>
              <div className="wk-tiles">
                {tiles.map((sec) => {
                  const own = weekPlans.filter((p) => p.ownerNodeId === sec.id);
                  if (own.length === 0) {
                    const isMine = mySections.some((m) => m.id === sec.id);
                    return (
                      <div key={sec.id} className="wk-tile wk-tile-empty">
                        <strong>{sec.name}</strong>
                        <span className="meta">No plan yet</span>
                        {isMine && (
                          <button type="button" className="link-btn" onClick={() => startFor(sec.id)}>
                            + Make plan
                          </button>
                        )}
                      </div>
                    );
                  }
                  return own.map((p) => (
                    <Link key={p.id} href={`/weekly-plans/${p.id}`} className="wk-tile">
                      <strong>{sec.name}</strong>
                      <span className="meta">
                        {offWeek(p)}
                        {p.title ? `${p.title} · ` : ''}
                        {p.itemCount} item{p.itemCount === 1 ? '' : 's'} · {p.completed} completed
                      </span>
                      <PlanTag status={p.status} />
                    </Link>
                  ));
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
