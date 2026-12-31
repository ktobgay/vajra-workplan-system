'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ClipboardCheck, Ruler, Scale, type LucideIcon } from 'lucide-react';
import { DateField } from '@/components/DateField';
import { ErrorCard, fmtDate, money, qty } from '@/components/store/shared';
import { ProjectPicker, useProjectRecord, type ProjectRecord } from '@/components/workdone/ProjectPicker';
import { CompareTable, Difference, Downloads, MeasureTable, perUnit, send } from '@/components/workdone/shared';
import { averageActual, progressOf, rateAnalysis, type BoqRow } from '@/lib/workDoneTypes';

type TabKey = 'abstract' | 'measurement' | 'compare';
const TABS: { key: TabKey; label: string; icon: LucideIcon }[] = [
  { key: 'abstract', label: 'Abstract and BOQ', icon: ClipboardCheck },
  { key: 'measurement', label: 'Measurements', icon: Ruler },
  { key: 'compare', label: 'Standard and actual cost', icon: Scale },
];

/** Work Done (VCSC-2): what the day-end measurements add up to, against the BOQ and the Rate Analysis. */
export default function WorkDonePage() {
  const { projects, projectId, pick, record, load, error, setError } = useProjectRecord();
  const [tab, setTabState] = useState<TabKey>('abstract');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (TABS.some((x) => x.key === t)) setTabState(t as TabKey);
  }, []);
  const setTab = (t: TabKey) => {
    setTabState(t);
    const q = new URLSearchParams(window.location.search);
    q.set('tab', t);
    window.history.replaceState(null, '', `?${q}`);
  };

  if (!projects) return error ? <ErrorCard msg={error} /> : <p>Loading…</p>;
  const toCheck = record?.entries.filter((e) => e.canCheck && !e.checkedBy).length ?? 0;
  const params = { projectId, what: tab, from, to };

  return (
    <div>
      <nav className="store-tabs" aria-label="Work Done sections">
        {TABS.map((t) => (
          <button key={t.key} type="button" className={`store-tab${tab === t.key ? ' store-tab-active' : ''}`} aria-current={tab === t.key ? 'page' : undefined} onClick={() => setTab(t.key)}>
            <t.icon size={16} />
            {t.label}
            {t.key === 'measurement' && toCheck > 0 && <span className="store-tab-badge" title={`${toCheck} waiting for your check`}>{toCheck}</span>}
          </button>
        ))}
        {record?.manage && <Link href="/master-data?tab=boq" className="store-tab" style={{ marginLeft: 'auto', textDecoration: 'none' }}>BOQ and rates setup</Link>}
      </nav>
      <div className="card wd-bar">
        <ProjectPicker projects={projects} value={projectId} onPick={pick} />
        <div className="wd-project">From<DateField value={from} onChange={setFrom} max={to || undefined} placeholder="Start" clearable /></div>
        <div className="wd-project">To<DateField value={to} onChange={setTo} min={from || undefined} placeholder="Today" clearable /></div>
        {record && record.items.length > 0 && (
          <span className="wd-downloads">
            <Downloads params={params} label="This list" />
            <Downloads params={{ ...params, what: 'all' }} label="All documents" />
          </span>
        )}
      </div>
      <ErrorCard msg={error} />
      {!record ? !error && projectId && <p>Loading…</p> : record.items.length === 0 ? (
        <div className="card">
          <strong>This project has no BOQ yet.</strong>
          <p className="meta">{record.manage ? 'Add it in Master Data → BOQ & Rates. Heads can then measure work in Work Distribution → Day-end entry.' : 'Ask the Project Coordinator or Project Engineer to add it.'}</p>
        </div>
      ) : tab === 'abstract' ? <Abstract d={record} from={from} to={to} />
        : tab === 'measurement' ? <Measurements key={projectId} d={record} from={from} to={to} onCheck={async (id, checked) => {
            const problem = await send(`/api/work-done/entries/${id}`, 'PATCH', { checked });
            await load();
            setError(problem);
          }} />
        : <Compare d={record} from={from} to={to} />}
    </div>
  );
}

const inPeriod = (date: string, from: string, to: string) => (!from || date >= from) && (!to || date <= to);
/** Table bodies in BOQ order, one per part of the BOQ. */
function Parts({ items, span, row }: { items: BoqRow[]; span: number; row: (i: BoqRow) => React.ReactNode }) {
  return (
    <>
      {[...new Set(items.map((i) => i.heading))].map((h) => (
        <tbody key={h}>
          {h && <tr className="wd-heading"><td colSpan={span}>{h}</td></tr>}
          {items.filter((i) => i.heading === h).map(row)}
        </tbody>
      ))}
    </>
  );
}
const name = (i: BoqRow) => `${i.itemNo ? `${i.itemNo} · ` : ''}${i.description}`;

function Abstract({ d, from, to }: { d: ProjectRecord; from: string; to: string }) {
  const rows = new Map(d.items.map((i) => [i.id, progressOf(i, d.entries, from, to)]));
  const items = d.items.filter((i) => i.active || rows.get(i.id)!.upTo > 0);
  const sum = (k: 'boqAmount' | 'nowAmount' | 'upToAmount') => items.reduce((n, i) => n + (rows.get(i.id)![k] ?? 0), 0);
  const over = items.filter((i) => rows.get(i.id)!.over);
  const open = items.some((i) => rows.get(i.id)!.unchecked > 0);
  const noRate = items.filter((i) => rows.get(i.id)!.rate == null).length;
  return (
    <div className="card">
      {over.length > 0 && <p className="wd-warn wd-bad" role="status">Over the BOQ quantity: {over.map((i) => `${name(i)} by ${qty(-rows.get(i.id)!.balance, i.unit)}`).join('; ')}.</p>}
      <div className="table-scroll">
        <table className="plan-table wd-num">
          <thead>
            <tr><th>Item</th><th>Unit</th><th>BOQ qty</th>{from && <><th>Previous</th><th>This period</th></>}<th>Up to date</th><th>Balance</th><th>Rate</th>{from && <th>This period (Nu.)</th>}<th>Up to date (Nu.)</th></tr>
          </thead>
          <Parts items={items} span={from ? 10 : 7} row={(i) => {
            const p = rows.get(i.id)!;
            const done = i.quantity ? Math.round((p.upTo / i.quantity) * 100) : null;
            return (
              <tr key={i.id}>
                <td className="wd-item">
                  {name(i)}
                  {done != null && <span className={`wd-progress${p.over ? ' is-over' : ''}`} role="img" aria-label={`${done}% done`}><i style={{ width: `${Math.min(100, done)}%` }} /><em>{done}%</em></span>}
                </td>
                <td>{i.unit}</td><td>{qty(i.quantity)}</td>{from && <><td>{qty(p.previous)}</td><td>{qty(p.now)}</td></>}<td><strong>{qty(p.upTo)}</strong></td>
                <td className={p.over ? 'wd-bad' : undefined}>{qty(p.balance)}</td><td>{money(p.rate)}</td>{from && <td>{money(p.nowAmount)}</td>}<td>{money(p.upToAmount)}</td>
              </tr>
            );
          }} />
          <tfoot>
            <tr><td>Total</td><td colSpan={from ? 7 : 5}>BOQ Nu. {money(sum('boqAmount'))}</td>{from && <td>{money(sum('nowAmount'))}</td>}<td>{money(sum('upToAmount'))}</td></tr>
          </tfoot>
        </table>
      </div>
      {open && <p className="meta">Includes measurements that are not checked yet.</p>}
      {noRate > 0 && <p className="meta">{noRate} item{noRate === 1 ? ' has' : 's have'} no rate, so {noRate === 1 ? 'it is' : 'they are'} not in the totals.</p>}
    </div>
  );
}

function Measurements({ d, from, to, onCheck }: { d: ProjectRecord; from: string; to: string; onCheck: (id: string, checked: boolean) => Promise<void> }) {
  const [mine, setMine] = useState(false);
  const [busy, setBusy] = useState('');
  const item = new Map(d.items.map((i) => [i.id, i]));
  const list = d.entries.filter((e) => inPeriod(e.date, from, to) && (!mine || (e.canCheck && !e.checkedBy))).reverse();
  return (
    <div className="card">
      <label className="wd-check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only what waits for my check</label>
      {list.length === 0 && <p className="meta">{mine ? 'Nothing is waiting for your check.' : 'Nothing measured in this period. Heads measure work in Work Distribution → Day-end entry.'}</p>}
      {list.map((e) => {
        const i = item.get(e.boqItemId)!;
        return (
          <article key={e.id} className="wd-record">
            <header>
              <div>
                <strong>{name(i)}</strong>
                <div className="meta">{fmtDate(e.date)} · {[e.site, e.unitName, e.workText].filter(Boolean).join(' · ')}</div>
              </div>
              <strong>{qty(e.quantity, i.unit)}</strong>
            </header>
            <MeasureTable lines={e.lines} unit={i.unit} />
            <div className="wd-actions">
              <span className="meta">Measured by {e.createdBy}.{e.checkedBy ? ` Checked by ${e.checkedBy}.` : ' Not checked yet.'}{e.remarks ? ` Remarks: ${e.remarks}` : ''}</span>
              {e.canCheck && (
                <button type="button" className={`btn ${e.checkedBy ? 'btn-secondary' : 'btn-primary'}`} disabled={!!busy} onClick={async () => { setBusy(e.id); await onCheck(e.id, !e.checkedBy); setBusy(''); }}>
                  {busy === e.id ? 'Saving…' : e.checkedBy ? 'Undo check' : 'Mark as checked'}
                </button>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function Compare({ d, from, to }: { d: ProjectRecord; from: string; to: string }) {
  const rows = d.items.map((i) => ({ i, entries: d.entries.filter((e) => e.boqItemId === i.id && inPeriod(e.date, from, to)) })).filter((r) => r.entries.length > 0);
  return (
    <div className="card">
      <p className="meta">Labour, materials and machinery for one unit, before the tools, water, profit and overhead percentages. One day can look high or low when materials are issued on a different day from the work, so trust the average more.</p>
      {rows.length === 0 && <p className="meta">Nothing measured in this period.</p>}
      {rows.map(({ i, entries }) => {
        const avg = averageActual(entries);
        const standard = rateAnalysis(i)?.direct.total;
        return (
          <article key={i.id} className="wd-record">
            <header>
              <div><strong>{name(i)}</strong><div className="meta">{avg ? `${qty(avg.quantity, i.unit)} over ${avg.days} day${avg.days === 1 ? '' : 's'}` : 'No actual cost yet: put the workers and materials on the work item.'}</div></div>
              {avg && <Difference actual={avg.total} standard={standard} />}
            </header>
            {avg && <CompareTable item={i} unit={i.unit} actual={avg} actualLabel="Actual average" />}
            <details>
              <summary>Day by day</summary>
              <div className="table-scroll">
                <table className="plan-table wd-num">
                  <thead><tr><th>Date and site</th><th>Qty</th><th>Standard</th><th>Actual</th><th>Difference</th></tr></thead>
                  <tbody>
                    {entries.map((e) => (
                      <tr key={e.id}>
                        <td className="wd-item">{fmtDate(e.date)} · {e.site}{e.notes.map((n) => <span key={n} className="meta" style={{ display: 'block' }}>{n}</span>)}</td>
                        <td>{qty(e.quantity)}</td><td>{money(standard)}</td><td>{money(perUnit(e)?.total)}</td>
                        <td>{e.actual ? <Difference actual={e.actual.perUnit} standard={standard} /> : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </article>
        );
      })}
    </div>
  );
}
