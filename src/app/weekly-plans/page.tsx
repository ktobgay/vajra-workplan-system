'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { DateField } from '@/components/DateField';
import WeeklyDashboard, { type StatusCounts, type WeekCounts } from '@/components/weekly/WeeklyDashboard';
import WeeklyPlanPanel, { type ProjectRow, type TopicRow } from '@/components/weekly/WeeklyPlanPanel';
import { toLocalISODate } from '@/lib/format';
import { colorForName } from '@/lib/orgColors';
import { formatDay, isoDay } from '@/lib/weeklyPlanShared';

type Plan = {
  id: string;
  weekStart: string;
  weekEnd: string;
  ownerNodeId: string | null;
  ownerName: string | null;
  canEdit: boolean;
  status: 'DRAFT' | 'PUBLISHED';
  itemCount: number;
  completed: number;
  bySection: Record<string, { items: number; completed: number }>;
  unfinished: number;
  byStatus: StatusCounts;
};
type Section = { id: string; name: string };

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

/** The week a plan belongs to: the one its first day falls in. */
const weekOf = (p: Plan) => mondayOf(isoDay(p.weekStart));

/** The week to open on: this week if it has a plan, else the next planned one, else the last one. */
function firstWeek(plans: Plan[]): string {
  const now = mondayOf(toLocalISODate(new Date()));
  const weeks = plans.map(weekOf).sort();
  return weeks.find((w) => w >= now) ?? weeks[weeks.length - 1] ?? now;
}

/** Every planned week with its items by status, newest first. */
function countWeeks(plans: Plan[]): WeekCounts[] {
  const out = new Map<string, StatusCounts>();
  for (const p of plans) {
    const c = out.get(weekOf(p)) ?? {};
    for (const [k, n] of Object.entries(p.byStatus)) c[k] = (c[k] ?? 0) + n;
    out.set(weekOf(p), c);
  }
  return Array.from(out, ([week, counts]) => ({ week, last: plusDays(week, 6), counts })).sort((a, b) => b.week.localeCompare(a.week));
}

export default function WeeklyPlansPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [totals, setTotals] = useState<StatusCounts>({});
  const [mySections, setMySections] = useState<Section[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [topics, setTopics] = useState<TopicRow[]>([]);
  const [week, setWeek] = useState<string | null>(null); // Monday of the week shown
  const [openSection, setOpenSection] = useState<string | null>(null); // the section box pressed
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    const d = await fetch('/api/weekly-plans')
      .then((r) => r.json())
      .catch(() => null);
    const rows: Plan[] = Array.isArray(d?.plans) ? d.plans : [];
    setPlans(rows);
    setTotals(d?.totals ?? {});
    setVersion((v) => v + 1);
    setCanManage(!!d?.canManage);
    setMySections(Array.isArray(d?.mySections) ? d.mySections : []);
    setSections(Array.isArray(d?.sections) ? d.sections : []);
    const asked = new URLSearchParams(window.location.search).get('date') || '';
    setWeek((w) => w ?? (/^\d{4}-\d{2}-\d{2}$/.test(asked) ? mondayOf(asked) : firstWeek(rows)));
  }, []);

  useEffect(() => {
    load();
    fetch('/api/projects?activeOnly=1')
      .then((r) => r.json())
      .then((d) => setProjects(Array.isArray(d) ? d : []));
    fetch('/api/topics?activeOnly=1')
      .then((r) => r.json())
      .then((d) => setTopics(Array.isArray(d) ? d : []));
  }, [load]);

  if (!week) return <p>Loading…</p>;

  const weekLast = plusDays(week, 6);
  const weekPlans = plans.filter((p) => weekOf(p) === week);
  const pcPlans = weekPlans.filter((p) => !p.ownerNodeId);
  // Another section's plan shows too when it gives this head work.
  const shown = [...sections];
  for (const p of weekPlans) {
    if (p.ownerNodeId && !shown.some((t) => t.id === p.ownerNodeId)) shown.push({ id: p.ownerNodeId, name: p.ownerName || 'A section' });
  }
  const isMine = (id: string) => mySections.some((m) => m.id === id);
  // A section head's own plan shows straight away; every other section is a box that opens its plan below.
  const direct = canManage ? [] : shown.filter((sec) => isMine(sec.id));
  const boxes = shown.filter((sec) => !direct.includes(sec));

  async function make(ownerNodeId: string | null, carryFromId?: string) {
    setBusy(true);
    setError('');
    const res = await fetch('/api/weekly-plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekStart: week, weekEnd: weekLast, ownerNodeId, carryFromId }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) setError(d.error || 'Could not make the plan.');
    await load();
    setBusy(false);
  }

  /** No plan yet for this planner: one press makes it for the week shown. */
  const makeRow = (ownerNodeId: string | null, name: string) => {
    const last = plans
      .filter((p) => p.canEdit && p.ownerNodeId === ownerNodeId && weekOf(p) < week && p.unfinished > 0)
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart))[0];
    return (
      <div key={ownerNodeId ?? 'pc'} className="card wk-panel" style={{ borderLeftColor: colorForName(name) || 'var(--color-primary-green)' }}>
        <div className="wk-panel-head">
          <div>
            <strong>{name}</strong>
            <span className="meta"> · No plan yet for this week</span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {last && (
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => make(ownerNodeId, last.id)} title={`Copies the unfinished items of ${formatDay(last.weekStart)} – ${formatDay(last.weekEnd)}`}>
                Make plan with {last.unfinished} unfinished item{last.unfinished === 1 ? '' : 's'}
              </button>
            )}
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => make(ownerNodeId)}>
              + Make plan
            </button>
          </div>
        </div>
      </div>
    );
  };
  const panel = (p: Plan, part?: string) => (
    <WeeklyPlanPanel key={`${p.id}:${part ?? ''}`} planId={p.id} projects={projects} topics={topics} onChanged={load} version={version} part={part} onAdded={part === 'bar' ? setOpenSection : undefined} addFor={part === 'bar' ? openSection : null} />
  );

  const sectionPlan = (sec: Section) => {
    const own = weekPlans.filter((p) => p.ownerNodeId === sec.id);
    if (own.length) return own.map((p) => panel(p));
    if (isMine(sec.id)) return makeRow(sec.id, sec.name);
    return (
      <div key={sec.id} className="card wk-panel meta" style={{ borderLeftColor: colorForName(sec.name) }}>
        {sec.name} has not made its own plan for this week.
      </div>
    );
  };

  return (
    <div>
      <WeeklyDashboard totals={totals} weeks={countWeeks(plans)} current={week} onPick={setWeek} mondayOf={mondayOf} version={version} />
      <div className="wk-week-head">
        <h2 style={{ margin: 0 }}>
          {formatDay(week)} – {formatDay(weekLast)}
          {week === mondayOf(toLocalISODate(new Date())) && <span className="meta"> · this week</span>}
        </h2>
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
      {error && (
        <p style={{ color: '#b03434', fontSize: 13 }} role="alert">
          {error}
        </p>
      )}

      {/* PC side: the PC's items show under each section; a section head sees their part here. */}
      {pcPlans.map((p) => panel(p, canManage ? 'bar' : undefined))}
      {pcPlans.length === 0 && (canManage ? makeRow(null, 'Project Coordinator’s plan') : <div className="card meta">The Project Coordinator has not sent a plan for this week.</div>)}

      {direct.map(sectionPlan)}

      {boxes.length > 0 && (
        <div className="card">
          <h3 style={{ margin: '0 0 10px' }}>Sections</h3>
          <div className="wk-tiles">
            {boxes.map((sec) => {
              const own = weekPlans.filter((p) => p.ownerNodeId === sec.id);
              const color = colorForName(sec.name) || 'var(--color-primary-green)';
              if (own.length === 0 && !isMine(sec.id) && !(canManage && pcPlans.length > 0)) {
                return (
                  <div key={sec.id} className="wk-tile wk-tile-empty" style={{ borderLeftColor: color }}>
                    <strong>{sec.name}</strong>
                    <span className="meta">No plan yet</span>
                  </div>
                );
              }
              const open = openSection === sec.id;
              const pcItems = pcPlans.reduce((t, p) => t + (p.bySection[sec.id]?.items ?? 0), 0);
              const ownItems = own.reduce((t, p) => t + p.itemCount, 0);
              const done = [...pcPlans.map((p) => p.bySection[sec.id]?.completed ?? 0), ...own.map((p) => p.completed)].reduce((t, n) => t + n, 0);
              const sent = own.every((p) => p.status === 'PUBLISHED');
              return (
                <button
                  key={sec.id}
                  type="button"
                  className="wk-tile"
                  aria-expanded={open}
                  style={open ? { borderColor: color, boxShadow: `0 0 0 1px ${color}` } : { borderLeftColor: color }}
                  onClick={() => setOpenSection(open ? null : sec.id)}
                >
                  <strong>{sec.name}</strong>
                  <span className="meta">
                    {canManage && `${pcItems} from PC · `}
                    {own.length ? `${ownItems} own` : 'no own plan yet'}
                    {done > 0 && ` · ${done} completed`}
                  </span>
                  {own.length > 0 && (
                    <span className={`tag ${sent ? 'tag-published' : 'tag-draft'}`} title="The section's own plan">
                      {sent ? 'OWN PLAN SENT' : 'OWN PLAN DRAFT'}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {boxes
        .filter((sec) => sec.id === openSection)
        .map((sec) => (
          <Fragment key={sec.id}>
            {canManage && pcPlans.map((p) => panel(p, sec.id))}
            {sectionPlan(sec)}
          </Fragment>
        ))}
    </div>
  );
}
