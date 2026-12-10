'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { ChevronLeft, ChevronRight, Download, TrendingDown, TrendingUp } from 'lucide-react';
import { DateField, MonthField } from '@/components/DateField';
import { toLocalISODate } from '@/lib/format';

type Totals = { lc: number; mc: number; total: number };
type Site = { site: string; lines: { description: string; lc: number; mc: number; total: number }[]; total: number };
type Item =
  | { kind: 'heading'; id: string; name: string; type: string; depth: number; ancestorIds: string[]; total: Totals }
  | { kind: 'unit'; id: string; name: string; type: string; ownSites: boolean; ancestorIds: string[]; sites: Site[]; total: Totals };
type Period = 'day' | 'week' | 'month' | 'year';
type Resp = {
  range: { period: Period; from: string; to: string; label: string; prev: string; next: string; anchor: string };
  items: Item[];
  total: Totals;
  scope: string[];
};

const PERIODS: { key: Period; label: string; now: string }[] = [
  { key: 'day', label: 'Daily', now: 'Today' },
  { key: 'week', label: 'Weekly', now: 'This week' },
  { key: 'month', label: 'Monthly', now: 'This month' },
  { key: 'year', label: 'Yearly', now: 'This year' },
];

const nu = (n: number) => (n ? `Nu. ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—');

function nowAnchor(p: Period) {
  const t = toLocalISODate(new Date());
  return p === 'year' ? t.slice(0, 4) : p === 'month' ? t.slice(0, 7) : t;
}

/** Narrow to one division/section/unit, dropping headings left with nothing under them. */
function filterItems(items: Item[], nodeId: string) {
  const out = nodeId ? items.filter((i) => i.ancestorIds.includes(nodeId)) : items;
  return out.filter((it, idx) => it.kind === 'unit' || out.slice(idx + 1).some((x) => x.kind === 'unit' && x.ancestorIds.includes(it.id)));
}

export default function ExpenseStatementPage() {
  const { data: session } = useSession();
  const [tab, setTab] = useState<'expense' | 'income'>('expense');
  const [period, setPeriod] = useState<Period>('week');
  const [anchor, setAnchor] = useState(() => nowAnchor('week'));
  const [showEmpty, setShowEmpty] = useState(false);
  const [nodeId, setNodeId] = useState('');
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!session?.user) return;
    setLoading(true);
    setError('');
    fetch(`/api/reports/expense-statement?period=${period}&anchor=${anchor}${showEmpty ? '&empty=1' : ''}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Could not load the statement.');
        setData(d);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [period, anchor, showEmpty, session?.user]);

  const items = useMemo(() => filterItems(data?.items ?? [], nodeId), [data, nodeId]);
  const total = useMemo(
    () => items.reduce((t, i) => (i.kind === 'unit' ? { lc: t.lc + i.total.lc, mc: t.mc + i.total.mc, total: t.total + i.total.total } : t), { lc: 0, mc: 0, total: 0 }),
    [items]
  );
  // Anything with sections/units under it can be picked as a filter.
  const filterOptions = useMemo(() => (data?.items ?? []).filter((i) => i.kind === 'heading' || !i.ownSites), [data]);
  const hasHeadings = items.some((i) => i.kind === 'heading');

  if (!session?.user) return null;

  const switchPeriod = (p: Period) => {
    setPeriod(p);
    // Stay on the same stretch of time: today if it's inside what's shown, else its first day.
    const today = nowAnchor('day');
    const base = data && today >= data.range.from && today < data.range.to ? today : data?.range.from ?? today;
    setAnchor(p === 'year' ? base.slice(0, 4) : p === 'month' ? base.slice(0, 7) : base);
  };
  const exportHref = `/api/reports/expense-statement/export?period=${period}&anchor=${anchor}${showEmpty ? '&empty=1' : ''}${nodeId ? `&node=${nodeId}` : ''}`;
  let sl = 0;

  return (
    <div>
      <div className="top-actions">
        <div>
          <h1 style={{ marginBottom: 2 }}>Expense &amp; Income Statement</h1>
          <p className="meta" style={{ margin: 0 }}>{data?.scope.length ? data.scope.join(', ') : 'Whole company'}</p>
        </div>
      </div>

      <nav className="store-tabs" aria-label="Statement">
        <button type="button" className={`store-tab${tab === 'expense' ? ' store-tab-active' : ''}`} onClick={() => setTab('expense')}>
          <TrendingDown size={16} /> Expense
        </button>
        <button type="button" className={`store-tab${tab === 'income' ? ' store-tab-active' : ''}`} onClick={() => setTab('income')}>
          <TrendingUp size={16} /> Income
        </button>
      </nav>

      {tab === 'income' ? (
        <div className="card xs-empty">
          <TrendingUp size={28} />
          <strong>Income isn’t recorded yet</strong>
          <span className="meta">Once income is entered in the system it will appear here beside the expenses.</span>
        </div>
      ) : (
        <>
          <div className="xs-toolbar">
            <div className="seg-toggle" role="tablist">
              {PERIODS.map((p) => (
                <button key={p.key} type="button" className={period === p.key ? 'active' : ''} onClick={() => switchPeriod(p.key)}>
                  {p.label}
                </button>
              ))}
            </div>
            <div className="xs-nav">
              <button className="icon-btn" type="button" onClick={() => data && setAnchor(data.range.prev)} title="Previous" disabled={!data}>
                <ChevronLeft size={16} />
              </button>
              {period === 'day' || period === 'week' ? (
                <DateField value={period === 'week' ? data?.range.anchor ?? anchor : anchor} onChange={(v) => v && setAnchor(v)} />
              ) : period === 'month' ? (
                <MonthField value={anchor} onChange={(v) => v && setAnchor(v)} />
              ) : (
                <strong className="xs-year">{anchor}</strong>
              )}
              <button className="icon-btn" type="button" onClick={() => data && setAnchor(data.range.next)} title="Next" disabled={!data}>
                <ChevronRight size={16} />
              </button>
              <button className="btn btn-secondary" type="button" onClick={() => setAnchor(nowAnchor(period))}>
                {PERIODS.find((p) => p.key === period)!.now}
              </button>
            </div>
            <span style={{ flex: 1 }} />
            <a className="btn btn-primary" href={exportHref}>
              <Download size={15} /> Export Excel
            </a>
          </div>

          <div className="xs-filters">
            {filterOptions.length > 1 && (
              <select value={nodeId} onChange={(e) => setNodeId(e.target.value)} aria-label="Show">
                <option value="">All {data?.scope.length ? 'my units' : 'divisions & units'}</option>
                {filterOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {'   '.repeat(o.ancestorIds.length - 1)}
                    {o.name}
                  </option>
                ))}
              </select>
            )}
            <label className="xs-check">
              <input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} />
              Show units with no expense
            </label>
          </div>

          {error && (
            <div className="card" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
              {error}
            </div>
          )}

          {data && (
            <div className="xs-summary">
              <div>
                <span>Labour cost</span>
                <strong>{nu(total.lc)}</strong>
              </div>
              <div>
                <span>Material cost</span>
                <strong>{nu(total.mc)}</strong>
              </div>
              <div className="xs-summary-total">
                <span>Total expense · {data.range.label}</span>
                <strong>{nu(total.total)}</strong>
              </div>
            </div>
          )}

          <div className={`card xs-card${loading ? ' xs-loading' : ''}`}>
            {!data && !error && <p className="meta" style={{ padding: 16 }}>Loading…</p>}
            {data && (
              <div className="table-scroll">
                <table className="xs-table">
                  <thead>
                    <tr>
                      <th rowSpan={2} style={{ width: 54 }}>
                        Sl. No
                      </th>
                      <th rowSpan={2}>Unit</th>
                      <th rowSpan={2}>Sites/Project</th>
                      <th rowSpan={2} style={{ minWidth: 240 }}>
                        Description of Work
                      </th>
                      <th colSpan={4} className="xs-band">
                        {data.range.label}
                      </th>
                    </tr>
                    <tr>
                      <th className="num">Labour Cost</th>
                      <th className="num">Material Cost</th>
                      <th className="num">Amount (LC+MC)</th>
                      <th className="num">Total Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.length === 0 && (
                      <tr>
                        <td colSpan={8} className="meta" style={{ padding: 24, textAlign: 'center' }}>
                          No expenses recorded for {data.range.label}.
                        </td>
                      </tr>
                    )}
                    {items.map((it) => {
                      if (it.kind === 'heading') {
                        if (!hasHeadings) return null;
                        return (
                          <tr key={it.id} className={`xs-heading xs-depth-${Math.min(it.depth, 2)}`}>
                            <td colSpan={4}>
                              {it.name}
                              <span className="xs-type">{it.type.toLowerCase()}</span>
                            </td>
                            <td className="num">{nu(it.total.lc)}</td>
                            <td className="num">{nu(it.total.mc)}</td>
                            <td className="num">{nu(it.total.total)}</td>
                            <td />
                          </tr>
                        );
                      }
                      sl++;
                      const sites = it.sites.length ? it.sites : [{ site: '', lines: [{ description: '', lc: 0, mc: 0, total: 0 }], total: 0 }];
                      const rowCount = sites.reduce((n, s) => n + s.lines.length, 0);
                      let first = true;
                      return (
                        <Fragment key={it.id}>
                          {sites.map((s, si) =>
                            s.lines.map((l, li) => {
                              const isFirst = first;
                              first = false;
                              return (
                                <tr key={`${si}-${li}`} className={isFirst ? 'xs-unit-first' : undefined}>
                                  {isFirst && (
                                    <>
                                      <td rowSpan={rowCount} className="xs-sl">
                                        {sl}
                                      </td>
                                      <td rowSpan={rowCount} className="xs-unit">
                                        {it.name}
                                        {it.ownSites && <div className="meta">own sites</div>}
                                      </td>
                                    </>
                                  )}
                                  {li === 0 && (
                                    <td rowSpan={s.lines.length} className="xs-site">
                                      {s.site || <span className="meta">—</span>}
                                    </td>
                                  )}
                                  <td>{l.description || <span className="meta">—</span>}</td>
                                  <td className="num xs-fig">{nu(l.lc)}</td>
                                  <td className="num xs-fig">{nu(l.mc)}</td>
                                  <td className="num xs-fig">{nu(l.total)}</td>
                                  {isFirst && (
                                    <td rowSpan={rowCount} className="num xs-unit-total">
                                      {nu(it.total.total)}
                                    </td>
                                  )}
                                </tr>
                              );
                            })
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                  {items.length > 0 && (
                    <tfoot>
                      <tr>
                        <td colSpan={4}>Total Expenses Amount</td>
                        <td className="num">{nu(total.lc)}</td>
                        <td className="num">{nu(total.mc)}</td>
                        <td className="num">{nu(total.total)}</td>
                        <td />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
