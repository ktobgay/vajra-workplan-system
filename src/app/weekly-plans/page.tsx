'use client';

import { useCallback, useEffect, useState } from 'react';
import { DateField } from '@/components/DateField';
import WeeklyDashboard, { type StatusCounts, type WeekCounts } from '@/components/weekly/WeeklyDashboard';
import WeeklySectionCard, { PcPlanTools, type ProjectRow, type TopicRow } from '@/components/weekly/WeeklyPlanPanel';
import { toLocalISODate } from '@/lib/format';
import { colorForName } from '@/lib/orgColors';
import { formatDay, isoDay } from '@/lib/weeklyPlanShared';

type Plan = {
  id: string;
  weekStart: string;
  weekEnd: string;
  ownerNodeId: string | null;
  ownerName: string | null;
  ownerType: string | null;
  ownerSectionId: string | null;
  canEdit: boolean;
  status: 'DRAFT' | 'PUBLISHED';
  itemCount: number;
  completed: number;
  bySection: Record<string, { items: number; completed: number }>;
  unfinished: number;
  byStatus: StatusCounts;
};
type Section = { id: string; name: string; type: string }; // units too on VCSC-2, where their heads plan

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
  const isMine = (id: string) => mySections.some((m) => m.id === id);
  const given = (p: Plan, id: string) => p.bySection[id]?.items ?? 0;
  /** Everything a section has this week: from the PC, its own plan, and sent by other sections. */
  const plansOf = (id: string) => ({
    pc: pcPlans.filter((p) => given(p, id) > 0),
    own: weekPlans.filter((p) => p.ownerNodeId === id),
    others: weekPlans.filter((p) => p.ownerNodeId && p.ownerNodeId !== id && p.status === 'PUBLISHED' && given(p, id) > 0),
  });
  // PC items without a section still need a place to be seen.
  const noSection = (p: Plan) => p.itemCount - sections.reduce((t, s) => t + given(p, s.id), 0);
  const loose = canManage ? pcPlans.reduce((t, p) => t + noSection(p), 0) : 0;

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
  const makeButtons = (ownerNodeId: string | null) => {
    const last = plans
      .filter((p) => p.canEdit && p.ownerNodeId === ownerNodeId && weekOf(p) < week && p.unfinished > 0)
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart))[0];
    return (
      <>
        {last && (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => make(ownerNodeId, last.id)} title={`Copies the unfinished items of ${formatDay(last.weekStart)} – ${formatDay(last.weekEnd)}`}>
            Make plan with {last.unfinished} unfinished item{last.unfinished === 1 ? '' : 's'}
          </button>
        )}
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => make(ownerNodeId)}>
          + Make plan
        </button>
      </>
    );
  };

  const sectionCard = (sec: Section) => {
    const { pc, own, others } = plansOf(sec.id);
    return (
      <WeeklySectionCard
        key={`${week}:${sec.id}`}
        section={sec}
        planIds={[...pc, ...own, ...others].map((p) => p.id)}
        sections={sections}
        canManage={canManage}
        makePlan={isMine(sec.id) ? makeButtons(sec.id) : undefined}
        projects={projects}
        topics={topics}
        onChanged={load}
        version={version}
      />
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

      {/* A section or unit head sees their own work straight away. */}
      {!canManage && sections.map(sectionCard)}
      {!canManage && sections.length === 0 && <div className="card meta">No work items were given to you for this week.</div>}

      {/* PC side: the plan's buttons on top, and a box for each section that opens its work below. */}
      {canManage && (
        <div className="card">
          {pcPlans.length === 0 ? (
            <div className="wk-panel-head" style={{ marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>
                Sections <span className="meta">· no PC’s plan yet for this week</span>
              </h3>
              <div className="wk-actions">{makeButtons(null)}</div>
            </div>
          ) : (
            pcPlans.map((p) => (
              <PcPlanTools
                key={p.id}
                title="Sections"
                plan={p}
                noSection={noSection(p)}
                week={{ first: isoDay(p.weekStart), last: isoDay(p.weekEnd) }}
                sections={sections}
                addFor={sections.some((x) => x.id === openSection) ? openSection! : ''}
                projects={projects}
                topics={topics}
                onChanged={load}
                onAdded={setOpenSection}
              />
            ))
          )}
          <div className="wk-tiles">
            {sections.map((sec) => {
              const { pc, own, others } = plansOf(sec.id);
              const color = colorForName(sec.name) || 'var(--color-primary-green)';
              const open = openSection === sec.id;
              const fromPc = pc.reduce((t, p) => t + given(p, sec.id), 0);
              const ownItems = own.reduce((t, p) => t + p.itemCount, 0);
              const itsUnit = (p: Plan) => p.ownerType === 'UNIT' && p.ownerSectionId === sec.id;
              const fromUnits = others.filter(itsUnit).reduce((t, p) => t + given(p, sec.id), 0);
              const outside = others.filter((p) => !itsUnit(p));
              const fromOthers = outside.reduce((t, p) => t + given(p, sec.id), 0);
              const outsideUnits = outside.some((p) => p.ownerType === 'UNIT');
              const done = own.reduce((t, p) => t + p.completed, 0) + [...pc, ...others].reduce((t, p) => t + (p.bySection[sec.id]?.completed ?? 0), 0);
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
                    {fromPc} from PC · {own.length ? `${ownItems} own` : 'no own plan yet'}
                    {fromUnits > 0 && ` · ${fromUnits} from its units`}
                    {fromOthers > 0 && ` · ${fromOthers} from other ${outsideUnits ? 'sections and units' : 'sections'}`}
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
            {loose > 0 && (
              <button type="button" className="wk-tile" aria-expanded={openSection === 'none'} onClick={() => setOpenSection(openSection === 'none' ? null : 'none')}>
                <strong>No section yet</strong>
                <span className="meta">{loose} from PC</span>
              </button>
            )}
          </div>
        </div>
      )}
      {canManage && sections.filter((sec) => sec.id === openSection).map(sectionCard)}
      {/* Someone on the PC side who also heads a unit plans for it here. */}
      {canManage && mySections.filter((m) => m.type === 'UNIT').map(sectionCard)}
      {canManage && openSection === 'none' && loose > 0 && (
        <WeeklySectionCard
          key={`${week}:none`}
          section={{ id: null, name: 'No section yet' }}
          planIds={pcPlans.map((p) => p.id)}
          sections={sections}
          canManage
          projects={projects}
          topics={topics}
          onChanged={load}
          version={version}
        />
      )}
    </div>
  );
}
