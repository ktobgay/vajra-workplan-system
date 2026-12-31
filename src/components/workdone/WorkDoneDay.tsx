'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Plus } from 'lucide-react';
import { DeleteButton, money, qty } from '@/components/store/shared';
import { boqRate, r2, standardDirect, WORK_DONE_SITE, type BoqRow, type EntryRow } from '@/lib/workDoneTypes';
import MeasureForm from './MeasureForm';
import { CompareTable, Difference, MeasureTable, perUnit, send } from './shared';

type DayGroup = { id: string; project: { id: string; name: string } | null; works: { key: string; label: string }[]; loose: { workers: number; labour: number; material: number }; entries: EntryRow[] };
type Day = { groups: Record<string, DayGroup>; boq: BoqRow[]; projects: { id: string; name: string }[]; done: Record<string, number> };
const DayContext = createContext<{ day: Day | null; reload: () => Promise<void> }>({ day: null, reload: async () => {} });

/** Loads the day's work done once for every site card. Nothing on VCSC-1. */
export function WorkDoneProvider({ distId, refreshKey, children }: { distId: string; refreshKey: unknown; children: ReactNode }) {
  const { data: session } = useSession();
  const on = (session?.user as any)?.site === WORK_DONE_SITE;
  const [day, setDay] = useState<Day | null>(null);
  const reload = useCallback(async () => {
    const res = await fetch(`/api/work-done/day?dist=${distId}`, { cache: 'no-store' }).catch(() => null);
    if (res?.ok) setDay(await res.json());
  }, [distId]);
  // Wages and materials change the cost, so it follows every change on the roster.
  useEffect(() => {
    if (on) reload();
  }, [on, reload, refreshKey]);
  return <DayContext.Provider value={{ day, reload }}>{children}</DayContext.Provider>;
}

/** Day-end entry of one site: what was measured for each work item, beside its cost. */
export function WorkDoneSection({ groupId, editable }: { groupId: string; editable: boolean }) {
  const { day, reload } = useContext(DayContext);
  const [open, setOpen] = useState(''); // work key being added to, or entry id being edited
  const [error, setError] = useState('');
  const group = day?.groups[groupId];
  if (!day || !group || (group.works.length === 0 && group.entries.length === 0)) return null;

  const works = [...group.works, ...(group.entries.some((e) => !e.workKey) ? [{ key: '', label: 'Work no longer in the plan' }] : [])];
  const form = (work: string, entry?: EntryRow) => (
    <MeasureForm
      key={entry?.id ?? work}
      groupId={groupId}
      work={work}
      boq={day.boq}
      projects={day.projects}
      projectId={group.project?.id ?? null}
      done={day.done}
      entry={entry}
      onCancel={() => setOpen('')}
      onSaved={async () => {
        await reload();
        setOpen('');
      }}
    />
  );
  async function remove(e: EntryRow, name: string) {
    if (!confirm(`Delete the measurement of ${name}?\n\n${qty(e.quantity)} comes off the work done. This cannot be undone.`)) return;
    setError(await send(`/api/work-done/entries/${e.id}`, 'DELETE'));
    await reload();
  }
  const { loose } = group;

  return (
    <section className="wd-day">
      <h5>Work done</h5>
      {day.boq.length === 0 && <p className="meta">No BOQ yet. The project side adds it in Master Data → BOQ &amp; Rates, then work can be measured here.</p>}
      {error && <p className="wd-bad" role="alert">{error}</p>}
      {works.map((w) => {
        const entries = group.entries.filter((e) => e.workKey === w.key);
        return (
          <div key={w.key || 'gone'} className="wd-work">
            <div className="wd-work-head">
              <strong>{w.label}</strong>
              {editable && w.key && day.boq.length > 0 && open !== w.key && (
                <button type="button" className="btn btn-secondary" onClick={() => setOpen(w.key)}>
                  <Plus size={15} /> {entries.length ? 'Another BOQ item' : 'Work done'}
                </button>
              )}
            </div>
            {entries.map((e) => {
              const item = day.boq.find((b) => b.id === e.boqItemId);
              const name = item ? `${item.itemNo ? `${item.itemNo} · ` : ''}${item.description}` : 'a deactivated BOQ item';
              if (open === e.id) return <div key={e.id}>{form(w.key, e)}</div>;
              const rate = item ? boqRate(item) : null;
              return (
                <details key={e.id} className="wd-entry">
                  <summary>
                    <span className="wd-entry-name">{name}<small>{e.checkedBy ? `Checked by ${e.checkedBy}` : 'Not checked yet'}</small></span>
                    <span><small>Quantity</small>{qty(e.quantity, item?.unit)}</span>
                    <span><small>Amount</small>{rate == null ? 'No rate' : money(r2(rate * e.quantity))}</span>
                    <span><small>Standard / {item?.unit}</small>{money(item && standardDirect(item)?.total)}</span>
                    <span><small>Actual / {item?.unit}</small>{money(e.actual?.perUnit)}</span>
                    <span><small>Difference</small>{e.actual ? <Difference actual={e.actual.perUnit} standard={item && standardDirect(item)?.total} /> : '—'}</span>
                  </summary>
                  {item && <MeasureTable lines={e.lines} unit={item.unit} />}
                  {item && (e.actual || standardDirect(item)) && <CompareTable item={item} unit={item.unit} actual={perUnit(e)} actualLabel="Actual today" />}
                  {e.notes.map((n) => <p key={n} className="meta">{n}</p>)}
                  <p className="meta">
                    Before the tools, water, profit and overhead percentages. Measured by {e.createdBy}.{e.checkedBy ? ` Checked by ${e.checkedBy}.` : ''}
                    {e.remarks ? ` Remarks: ${e.remarks}` : ''}
                  </p>
                  {editable && !e.checkedBy && item && (
                    <div className="wd-actions">
                      <button type="button" className="btn btn-secondary" onClick={() => setOpen(e.id)}>Edit</button>
                      <DeleteButton label="Delete" title="Delete this measurement" onClick={() => remove(e, name)} />
                    </div>
                  )}
                </details>
              );
            })}
            {open === w.key && w.key && form(w.key)}
          </div>
        );
      })}
      {(loose.workers > 0 || loose.material > 0) && (
        <p className="wd-warn">
          Not on any work item, so not in the actual cost:{' '}
          {[loose.workers ? `${loose.workers} worker${loose.workers === 1 ? '' : 's'} (Nu. ${money(loose.labour)})` : '', loose.material ? `materials (Nu. ${money(loose.material)})` : ''].filter(Boolean).join(' and ')}. Pick their work item above.
        </p>
      )}
      <Link href={`/work-done${group.project ? `?project=${group.project.id}` : ''}`} className="wd-link">Abstract and BOQ progress →</Link>
    </section>
  );
}
