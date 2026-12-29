'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Award, BellRing, CalendarCheck, CalendarDays, CircleAlert, CircleCheck, CircleDashed, ClipboardList, Clock, PackageSearch, ScrollText, UsersRound, Warehouse, Workflow, type LucideIcon,
} from 'lucide-react';
import { toLocalISODate, formatDateTime12h } from '@/lib/format';
import { WEEKLY_STATUSES } from '@/lib/weeklyPlanShared';
import type { DayStep, SiteOperations, SubTask, Task, TaskAction, TaskWhen } from '@/lib/siteOperationsTypes';

const ICON: Record<Task['kind'], LucideIcon> = {
  Weekly: CalendarDays, 'Work Plan': ClipboardList, Distribution: Workflow, Leave: CalendarCheck, Workers: UsersRound, Materials: PackageSearch, Store: Warehouse, 'Muster Roll': ScrollText, PMS: Award,
};
const STEP_ICON: Record<DayStep['state'], LucideIcon> = { ok: CircleCheck, warn: Clock, late: CircleAlert, wait: CircleDashed };
const GROUPS: { key: TaskWhen; label: string }[] = [
  { key: 'LATE', label: 'Late' },
  { key: 'TODAY', label: 'Do today' },
  { key: 'WEEK', label: 'This week' },
];

async function send(url: string, method: string, body: unknown): Promise<{ error?: string; data?: any }> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  if (!res) return { error: 'No connection. Check the internet and try again.' };
  const data = await res.json().catch(() => ({}));
  return res.ok ? { data } : { error: data.error || 'Could not save. Try again.' };
}

/** One yes or no. A "no" asks once more, because it can't be taken back. */
function ActionButtons({ actions, busy, onRun }: { actions: TaskAction[]; busy: boolean; onRun: (a: TaskAction) => void }) {
  const [sure, setSure] = useState<TaskAction | null>(null);
  if (sure)
    return (
      <>
        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => onRun(sure)}>
          Yes, {sure.label.toLowerCase()}
        </button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setSure(null)}>
          Cancel
        </button>
      </>
    );
  return (
    <>
      {actions.map((a) => (
        <button key={a.label} type="button" className={`btn ${a.negative ? 'btn-secondary so-no' : 'btn-primary'}`} disabled={busy} onClick={() => (a.negative ? setSure(a) : onRun(a))}>
          {a.label}
        </button>
      ))}
    </>
  );
}

function SubRow({ sub, onStatus, onRemind }: { sub: SubTask; onStatus: (s: SubTask, status: string) => Promise<boolean>; onRemind: (s: SubTask) => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState(sub.status ?? '');
  const remindedToday = !!sub.remindedAt && toLocalISODate(new Date(sub.remindedAt)) === toLocalISODate(new Date());
  return (
    <div className="so-sub">
      <div className="so-sub-text">
        <strong>{sub.title}</strong>
        <span>{sub.meta}</span>
        {sub.act === 'remind' && sub.remindedAt && <span>Last reminded {formatDateTime12h(sub.remindedAt)}</span>}
        {sub.act === 'none' && sub.who === '' && <span>No head is set for this unit</span>}
      </div>
      {sub.act === 'status' && (
        <select
          aria-label={`Status of ${sub.title}`}
          value={value}
          disabled={busy}
          onChange={async (e) => {
            const was = value;
            setValue(e.target.value);
            setBusy(true);
            if (!(await onStatus(sub, e.target.value))) setValue(was);
            setBusy(false);
          }}
        >
          <option value="" disabled>
            Choose status
          </option>
          {WEEKLY_STATUSES.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
      )}
      {sub.act === 'remind' && (
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy || remindedToday}
          title={`Shows on the Site Operations page of ${sub.who}`}
          onClick={async () => {
            setBusy(true);
            await onRemind(sub);
            setBusy(false);
          }}
        >
          {remindedToday ? 'Reminded' : 'Remind'}
        </button>
      )}
      {sub.act === 'link' && sub.href && (
        <Link className="btn btn-secondary" href={sub.href}>
          {sub.button}
        </Link>
      )}
    </div>
  );
}

export default function SiteOperationsPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const [data, setData] = useState<SiteOperations | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<string>('All');
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const asked = useRef(0);

  const say = (text: string, bad = false) => {
    setToast({ text, bad });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), bad ? 7000 : 4000);
  };

  const load = useCallback(async () => {
    const mineIs = ++asked.current;
    const res = await fetch(`/api/site-operations?date=${toLocalISODate(new Date())}`).catch(() => null);
    const d = await res?.json().catch(() => null);
    if (mineIs !== asked.current) return; // a newer load is on its way
    if (!res?.ok || !d) {
      setError(d?.error || 'Could not load your tasks.');
      return;
    }
    if (!d.canView) {
      router.replace('/work-plans');
      return;
    }
    setError('');
    setData(d);
    window.dispatchEvent(new CustomEvent('site-operations-count', { detail: d.tasks.length }));
  }, [router]);

  useEffect(() => {
    load();
    const again = () => document.visibilityState === 'visible' && load();
    const t = setInterval(again, 3 * 60 * 1000);
    document.addEventListener('visibilitychange', again);
    return () => {
      clearInterval(t);
      clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', again);
    };
  }, [load]);

  async function run(task: Task, a: TaskAction) {
    setBusy(task.id);
    let failed = '';
    if (a.run.kind === 'leave') {
      const { id, step, ok } = a.run;
      const body = step === 'supervisor' ? { id, action: 'supervisor_review', supervisorStatus: ok ? 'RECOMMENDED' : 'NOT_RECOMMENDED' } : { id, action: 'final_decision', finalStatus: ok ? 'APPROVED' : 'NOT_APPROVED' };
      failed = (await send('/api/daily-attendance/leave', 'PATCH', body)).error ?? '';
    } else {
      for (const id of a.run.ids) {
        failed = (await send(`/api/reservations/${id}`, 'PATCH', { decision: a.run.ok ? 'accept' : 'reject' })).error ?? '';
        if (failed) break;
      }
    }
    await load();
    setBusy(null);
    if (failed) say(failed, true);
    else say(a.done);
  }
  async function sendStatus(sub: SubTask, status: string) {
    const { error } = await send(sub.itemPath!, 'PATCH', { status });
    if (error) {
      say(error, true);
      return false;
    }
    say(`${sub.title}: ${WEEKLY_STATUSES.find((s) => s.key === status)?.label} sent`);
    await load();
    return true;
  }
  async function remind(sub: SubTask) {
    const { error, data: d } = await send('/api/site-operations/remind', 'POST', { key: sub.key, date: toLocalISODate(new Date()) });
    if (error) say(error, true);
    else say(`${d.names} will see your reminder on Site Operations`);
    await load();
    return !error;
  }

  if (!data)
    return error ? (
      <div className="card" role="alert">
        <p style={{ color: 'var(--danger)', marginTop: 0 }}>{error}</p>
        <button type="button" className="btn btn-secondary" onClick={load}>
          Try again
        </button>
      </div>
    ) : (
      <p>Loading…</p>
    );

  const { tasks } = data;
  const kinds = [...new Set(tasks.map((t) => t.kind))];
  const active = kinds.includes(filter as Task['kind']) ? filter : 'All';
  const shown = tasks.filter((t) => active === 'All' || t.kind === active);
  const late = tasks.filter((t) => t.when === 'LATE').length;
  const total = WEEKLY_STATUSES.reduce((t, s) => t + (data.week.counts[s.key] ?? 0), 0);
  const name = session?.user?.name ?? '';

  return (
    <div className="so">
      <div className="so-head">
        <div>
          <h1>
            {name ? `${name}, ` : ''}
            {tasks.length === 0 ? 'you’re all caught up' : `${tasks.length} thing${tasks.length === 1 ? ' needs' : 's need'} you${late ? `, ${late} late` : ''}`}
          </h1>
          {data.heads.length > 0 && <p>{data.heads.join(', ')}</p>}
        </div>
        <div className="so-quick">
          {data.quick.map((q) => (
            <Link key={q.href} href={q.href} className="btn btn-secondary">
              {q.label}
            </Link>
          ))}
        </div>
      </div>
      {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error} The list below may be out of date.</p>}

      <nav className="so-day" aria-label="Today">
        {data.day.map((s) => {
          const Icon = STEP_ICON[s.state];
          return (
            <Link key={s.label} href={s.href} className={`so-step so-${s.state}`}>
              <Icon size={18} aria-hidden="true" />
              <span>
                <strong>{s.label}</strong>
                <small>{s.note}</small>
              </span>
            </Link>
          );
        })}
      </nav>

      <div className="so-cols">
        <section>
          <div className="so-list-head">
            <h2>Needs your action</h2>
            {kinds.length > 1 && (
              <div className="so-filters">
                {['All', ...kinds].map((k) => (
                  <button key={k} type="button" aria-pressed={k === active} onClick={() => setFilter(k)}>
                    {k} {k === 'All' ? tasks.length : tasks.filter((t) => t.kind === k).length}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="so-list">
            {tasks.length === 0 && (
              <div className="so-none">
                <CircleCheck size={34} aria-hidden="true" />
                <strong>Nothing needs you right now</strong>
                New requests will show up here.
              </div>
            )}
            {GROUPS.map((g) => {
              const list = shown.filter((t) => t.when === g.key);
              if (list.length === 0) return null;
              return (
                <div key={g.key}>
                  <h3 className={`so-group so-group-${g.key}`}>
                    {g.label} <span>{list.length}</span>
                  </h3>
                  {list.map((t) => {
                    const Icon = ICON[t.kind];
                    const expands = !!t.subs || !!t.details;
                    const isOpen = open === t.id;
                    return (
                      <article key={t.id} className="so-item">
                        <div className="so-row">
                          <span className="so-icon">
                            <Icon size={18} aria-hidden="true" />
                          </span>
                          <div className="so-text">
                            <strong>{t.title}</strong>
                            <p>
                              {t.late && <em>{t.late} </em>}
                              {t.meta}
                            </p>
                            {t.reminder && (
                              <p className="so-reminder">
                                <BellRing size={14} aria-hidden="true" /> {t.reminder.by} reminded you, {formatDateTime12h(t.reminder.at)}
                              </p>
                            )}
                          </div>
                          <div className="so-actions">
                            {expands ? (
                              <button type="button" className={`btn ${isOpen ? 'btn-secondary' : 'btn-primary'}`} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : t.id)}>
                                {isOpen ? 'Close' : t.button}
                              </button>
                            ) : t.actions ? (
                              <ActionButtons actions={t.actions} busy={busy === t.id} onRun={(a) => run(t, a)} />
                            ) : (
                              <Link href={t.href!} className="btn btn-primary">
                                {t.button}
                              </Link>
                            )}
                          </div>
                        </div>
                        {isOpen && expands && (
                          <div className="so-more">
                            {t.subs && (
                              <div className="so-panel">
                                {t.subs.map((s) => (
                                  <SubRow key={`${s.id}:${s.status ?? ''}`} sub={s} onStatus={sendStatus} onRemind={remind} />
                                ))}
                              </div>
                            )}
                            {t.details && (
                              <>
                                <dl className="so-panel so-details">
                                  {t.details.map(([k, v]) => (
                                    <div key={k}>
                                      <dt>{k}</dt>
                                      <dd>{v}</dd>
                                    </div>
                                  ))}
                                </dl>
                                <div className="so-actions so-actions-left">
                                  {t.actions && <ActionButtons actions={t.actions} busy={busy === t.id} onRun={(a) => run(t, a)} />}
                                  {t.href && (
                                    <Link href={t.href} className="so-link">
                                      Change dates or add a note
                                    </Link>
                                  )}
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </section>

        <aside className="so-side">
          <section>
            <h2>{data.week.label}</h2>
            {total === 0 ? (
              <p className="so-muted">No weekly items this week.</p>
            ) : (
              <>
                <div className="so-bar" aria-hidden="true">
                  {WEEKLY_STATUSES.map((s) => (data.week.counts[s.key] ? <i key={s.key} className={`so-c-${s.key}`} style={{ flex: data.week.counts[s.key] }} /> : null))}
                </div>
                <ul className="so-legend">
                  {WEEKLY_STATUSES.map((s) => (
                    <li key={s.key}>
                      <i className={`so-c-${s.key}`} />
                      {s.label}
                      <strong>{data.week.counts[s.key] ?? 0}</strong>
                    </li>
                  ))}
                  <li className="so-muted">
                    Total items this week<strong>{total}</strong>
                  </li>
                </ul>
              </>
            )}
          </section>
          <section>
            <h2>Waiting on others</h2>
            {data.waiting.length === 0 && <p className="so-muted">You are not waiting for anything.</p>}
            {data.waiting.slice(0, 8).map((w, i) => (
              <Link key={i} href={w.href} className="so-wait">
                {w.title}
                <span>{w.meta}</span>
              </Link>
            ))}
            {data.waiting.length > 8 && <p className="so-muted">and {data.waiting.length - 8} more</p>}
          </section>
        </aside>
      </div>
      <div className={`so-toast ${toast ? 'is-on' : ''} ${toast?.bad ? 'is-bad' : ''}`} role="status">
        {toast?.text}
      </div>
    </div>
  );
}
