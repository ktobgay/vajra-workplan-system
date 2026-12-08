'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { buildOrgColorMap } from '@/lib/orgColors';
import { toLocalISODate } from '@/lib/format';

type ExpenseRow = { siteLocation: string; description: string; lc: number; mc: number; total: number };
type ExpenseTotals = { lc: number; mc: number; total: number };
type ExpenseNode = {
  id: string;
  name: string;
  type: string;
  ownRows: ExpenseRow[];
  ownTotal: ExpenseTotals;
  rollupTotal: ExpenseTotals;
  children: ExpenseNode[];
};
type TrendWeek = { weekStart: string; lc: number; mc: number; total: number };
type TopSite = ExpenseRow & { orgNodeId: string };
type WeeklyExpenseResponse = {
  weekStart: string;
  weekEnd: string;
  // The node(s) a head's own dashboard covers; null = company-wide (Admin/Director).
  scope: { id: string; name: string; type: string }[] | null;
  tree: ExpenseNode[];
  companyTotals: ExpenseTotals;
  topSites: TopSite[];
  trend: TrendWeek[];
};

const LC_COLOR = '#2e7d32'; // brand primary green
const MC_COLOR = '#c79341'; // brand warm gold
const FALLBACK_COLOR = '#6a4b33'; // brand soft clay — nodes with no section color

function money(n: number) {
  return n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

function mondayOf(d: Date): Date {
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const monday = new Date(d);
  monday.setDate(d.getDate() + diff);
  monday.setHours(0, 0, 0, 0);
  return monday;
}
function addDays(d: Date, n: number) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}
function fmtISO(d: Date) {
  return toLocalISODate(d);
}
function fmtShort(iso: string) {
  // 'YYYY-MM' (monthly trend points) → "Jan 26"; 'YYYY-MM-DD' → "5 Jan"
  if (iso.length === 7) return new Intl.DateTimeFormat('en-GB', { month: 'short', year: '2-digit' }).format(new Date(iso + '-01T00:00:00'));
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(iso + 'T00:00:00'));
}

type Period = 'week' | 'month' | 'year';
const PERIOD_WORD: Record<Period, string> = { week: 'this week', month: 'this month', year: 'this year' };

export default function DashboardPage() {
  const { data: session } = useSession();

  const [period, setPeriod] = useState<Period>('week');
  const [weekMonday, setWeekMonday] = useState<Date>(() => mondayOf(new Date()));
  const [monthAnchor, setMonthAnchor] = useState<Date>(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [year, setYear] = useState<number>(() => new Date().getFullYear());
  const [data, setData] = useState<WeeklyExpenseResponse | null>(null);
  const [orgTree, setOrgTree] = useState<any[]>([]);
  const [error, setError] = useState('');

  const colorMap = useMemo(() => buildOrgColorMap(orgTree), [orgTree]);

  useEffect(() => {
    if (!session?.user) return;
    fetch('/api/org').then((r) => r.json()).then((d) => setOrgTree(Array.isArray(d) ? d : []));
  }, [session?.user]);

  // The API decides the scope: company-wide for Admin/Director, the node(s)
  // they head for anyone else, refused for someone who heads nothing.
  useEffect(() => {
    if (!session?.user) return;
    setError('');
    const q =
      period === 'week'
        ? `period=week&weekStart=${fmtISO(weekMonday)}`
        : period === 'month'
          ? `period=month&month=${fmtISO(monthAnchor).slice(0, 7)}`
          : `period=year&year=${year}`;
    setData(null);
    fetch(`/api/reports/weekly-expense?${q}`)
      .then(async (r) => {
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          throw new Error(d.error || 'Failed to load the dashboard.');
        }
        return r.json();
      })
      .then(setData)
      .catch((e) => setError(e.message));
  }, [period, weekMonday, monthAnchor, year, session?.user]);

  if (!session?.user) return null;

  const weekSunday = addDays(weekMonday, 6);
  const word = PERIOD_WORD[period];
  const step = (dir: number) => {
    if (period === 'week') setWeekMonday(addDays(weekMonday, 7 * dir));
    else if (period === 'month') setMonthAnchor(new Date(monthAnchor.getFullYear(), monthAnchor.getMonth() + dir, 1));
    else setYear(year + dir);
  };
  const goNow = () => {
    const t = new Date();
    if (period === 'week') setWeekMonday(mondayOf(t));
    else if (period === 'month') setMonthAnchor(new Date(t.getFullYear(), t.getMonth(), 1));
    else setYear(t.getFullYear());
  };
  const rangeLabel =
    period === 'week'
      ? `${fmtShort(fmtISO(weekMonday))} – ${fmtShort(fmtISO(weekSunday))}, ${weekSunday.getFullYear()}`
      : period === 'month'
        ? new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(monthAnchor)
        : String(year);
  const scoped = !!data?.scope;
  const scopeNames = data?.scope?.map((n) => n.name).join(', ') ?? '';

  // Company-wide: top-level divisions. A head's own dashboard: the sections/
  // units under what they head (plus that node's own direct work) — a single
  // bar for a unit head with nothing beneath them isn't worth a chart.
  // When everything sits under a single division, chart the level below it
  // instead — one bar tells you nothing.
  const singleRoot = !scoped && data?.tree.length === 1 && data.tree[0].children.length > 0;
  const spendRows = !data
    ? []
    : !scoped && !singleRoot
      ? data.tree.map((n) => ({ id: n.id, label: n.name, sub: n.type, value: n.rollupTotal.total }))
      : data.tree.flatMap((root) =>
          root.children.length === 0
            ? [{ id: root.id, label: root.name, sub: root.type, value: root.rollupTotal.total }]
            : [
                ...(root.ownRows.length > 0
                  ? [{ id: `${root.id}-own`, label: `${root.name} — own sites`, sub: 'own work', value: root.ownTotal.total }]
                  : []),
                ...root.children.map((c) => ({ id: c.id, label: c.name, sub: c.type, value: c.rollupTotal.total })),
              ]
        );
  const divisionRows = [...spendRows].sort((a, b) => b.value - a.value);
  // Change vs the previous week/month (the trend's last two points); a year's
  // trend is its own months, so there's nothing to compare it with there.
  const change = (() => {
    if (!data || period === 'year' || data.trend.length < 2) return undefined;
    // Only for a finished week/month — a period still in progress always looks "down".
    const periodEnd = period === 'week' ? addDays(weekMonday, 7) : new Date(monthAnchor.getFullYear(), monthAnchor.getMonth() + 1, 1);
    if (periodEnd > new Date()) return undefined;
    const prev = data.trend[data.trend.length - 2].total;
    const cur = data.trend[data.trend.length - 1].total;
    if (!prev) return undefined;
    return { pct: ((cur - prev) / prev) * 100, label: period === 'week' ? 'vs last week' : 'vs last month' };
  })();
  const nodeNames = new Map<string, string>();
  const collectNames = (n: ExpenseNode) => {
    nodeNames.set(n.id, n.name);
    n.children.forEach(collectNames);
  };
  data?.tree.forEach(collectNames);
  const showSpendChart = !scoped || divisionRows.length > 1;

  return (
    <div>
      <div className="top-actions">
        <div>
          <h1>Expense Dashboard{scoped ? ` — ${scopeNames}` : ''}</h1>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="seg-toggle" role="tablist">
            {(['week', 'month', 'year'] as Period[]).map((p) => (
              <button key={p} type="button" className={period === p ? 'active' : ''} onClick={() => setPeriod(p)}>
                {p === 'week' ? 'Weekly' : p === 'month' ? 'Monthly' : 'Yearly'}
              </button>
            ))}
          </div>
          <button className="icon-btn" type="button" onClick={() => step(-1)} title={`Previous ${period}`}>
            ‹
          </button>
          <strong style={{ whiteSpace: 'nowrap', minWidth: 120, textAlign: 'center' }}>{rangeLabel}</strong>
          <button className="icon-btn" type="button" onClick={() => step(1)} title={`Next ${period}`}>
            ›
          </button>
          <button className="btn btn-secondary" type="button" onClick={goNow}>
            {word.replace('this', 'This')}
          </button>
        </div>
      </div>

      {error && (
        <div className="card" style={{ borderColor: '#b03434', color: '#b03434' }}>
          {error}
        </div>
      )}

      {!data && !error && <p style={{ color: 'var(--text-muted)' }}>Loading…</p>}

      {data && (
        <>
          <div className="stat-tile-row">
            <StatTile label={`Total expense (${word})`} value={data.companyTotals.total} color="var(--color-primary-brown)" change={change} />
            <StatTile
              label="Labour cost"
              value={data.companyTotals.lc}
              color={LC_COLOR}
              note={data.companyTotals.total ? `${Math.round((data.companyTotals.lc / data.companyTotals.total) * 100)}% of total` : undefined}
            />
            <StatTile
              label="Material cost"
              value={data.companyTotals.mc}
              color={MC_COLOR}
              note={data.companyTotals.total ? `${Math.round((data.companyTotals.mc / data.companyTotals.total) * 100)}% of total` : undefined}
            />
          </div>

          <div className="dashboard-grid">
            <div className="card chart-card" style={{ flex: '3 1 520px' }}>
              <h3>Expense trend <span className="meta">{period === 'week' ? 'last 8 weeks' : period === 'month' ? 'last 12 months' : `${year}, by month`}</span></h3>
              <TrendChart weeks={data.trend} />
            </div>
            {showSpendChart && (
              <div className="card chart-card" style={{ flex: '2 1 340px' }}>
                <h3>{scoped || singleRoot ? 'By section / unit' : 'By division'}</h3>
                {divisionRows.length === 0 ? (
                  <p className="meta">No expense recorded {word}.</p>
                ) : (
                  <HBarChart
                    items={divisionRows.map((n) => ({
                      ...n,
                      sub: undefined,
                      color: colorMap[n.id.replace(/-own$/, '')] || FALLBACK_COLOR,
                    }))}
                  />
                )}
              </div>
            )}
          </div>

          <div className="card chart-card">
            <h3>Top sites / work items <span className="meta">{word}</span></h3>
            {data.topSites.length === 0 ? (
              <p className="meta">No expense recorded {word}.</p>
            ) : (
              <TopSites rows={data.topSites} names={nodeNames} />
            )}
          </div>

          <ExpenseStatement
            tree={data.tree}
            title={`${period === 'week' ? 'Weekly' : period === 'month' ? 'Monthly' : 'Yearly'} Expense Statement`}
            word={word}
            colorMap={colorMap}
            emptyText={`No expense recorded ${scoped ? `for ${scopeNames}` : 'for any unit'} ${word}.`}
          />
        </>
      )}
    </div>
  );
}

function StatTile({ label, value, color, note, change }: { label: string; value: number; color: string; note?: string; change?: { pct: number; label: string } }) {
  return (
    <div className="stat-tile">
      <div className="stat-tile-label">{label}</div>
      <div className="stat-tile-value" style={{ color }}>
        Nu. {money(value)}
      </div>
      {note && <div className="meta" style={{ marginTop: 4, marginBottom: 0 }}>{note}</div>}
      {change && (
        <div className="meta" style={{ marginTop: 4, marginBottom: 0, color: change.pct > 0 ? '#b03434' : 'var(--color-primary-green)', fontWeight: 600 }}>
          {change.pct > 0 ? '▲' : '▼'} {Math.abs(change.pct).toFixed(0)}% {change.label}
        </div>
      )}
    </div>
  );
}

function HBarChart({ items }: { items: { id: string; label: string; sub?: string; value: number; color: string }[] }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  const [hovered, setHovered] = useState<string | null>(null);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {items.map((item) => {
        const pct = (item.value / max) * 100;
        const isHovered = hovered === item.id;
        return (
          <div
            key={item.id}
            onMouseEnter={() => setHovered(item.id)}
            onMouseLeave={() => setHovered(null)}
            style={{ display: 'flex', alignItems: 'center', gap: 10 }}
          >
            <div style={{ width: 170, flexShrink: 0, fontSize: 12.5, textAlign: 'right' }}>
              <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>{item.label}</div>
              {item.sub && (
                <div className="meta" style={{ marginBottom: 0 }}>
                  {item.sub}
                </div>
              )}
            </div>
            <div style={{ flex: 1, position: 'relative', display: 'flex', alignItems: 'center' }}>
              <div
                className="hbar-track"
                style={{
                  width: `${pct}%`,
                  background: item.color,
                  opacity: isHovered ? 1 : 0.88,
                  boxShadow: isHovered ? `0 0 0 2px ${item.color}55` : undefined,
                }}
              />
              <span className="hbar-value">Nu. {money(item.value)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TrendChart({ weeks }: { weeks: TrendWeek[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const width = 640;
  const height = 220;
  const padL = 46;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const max = Math.max(1, ...weeks.map((w) => w.total));

  const points = weeks.map((w, i) => {
    const x = padL + (weeks.length === 1 ? innerW / 2 : (i / (weeks.length - 1)) * innerW);
    const y = padT + innerH - (w.total / max) * innerH;
    return { ...w, x, y };
  });

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1]?.x ?? padL} ${padT + innerH} L ${points[0]?.x ?? padL} ${padT + innerH} Z`;

  const gridLines = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', overflow: 'visible' }}>
        <defs>
          <linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={LC_COLOR} stopOpacity="0.28" />
            <stop offset="100%" stopColor={LC_COLOR} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {gridLines.map((g) => {
          const y = padT + innerH - g * innerH;
          return (
            <line key={g} x1={padL} x2={width - padR} y1={y} y2={y} stroke="var(--border)" strokeWidth={1} />
          );
        })}
        {gridLines.map((g) => {
          const y = padT + innerH - g * innerH;
          return (
            <text key={g} x={padL - 8} y={y + 4} textAnchor="end" fontSize={10} fill="var(--text-muted)">
              {money(max * g)}
            </text>
          );
        })}

        {points.length > 1 && <path d={areaPath} fill="url(#trendFill)" stroke="none" />}
        {points.length > 1 && <path d={linePath} fill="none" stroke={LC_COLOR} strokeWidth={2} strokeLinejoin="round" />}

        {points.map((p, i) => (
          <g key={i}>
            <circle cx={p.x} cy={p.y} r={12} fill="transparent" onMouseEnter={() => setHovered(i)} onMouseLeave={() => setHovered(null)} />
            <circle cx={p.x} cy={p.y} r={hovered === i ? 5 : 3.5} fill={LC_COLOR} stroke="#fff" strokeWidth={1.5} />
            <text x={p.x} y={height - 8} textAnchor="middle" fontSize={9.5} fill="var(--text-muted)">
              {fmtShort(p.weekStart)}
            </text>
          </g>
        ))}

        {points.length > 0 && (
          <text x={points[points.length - 1].x} y={points[points.length - 1].y - 12} textAnchor="middle" fontSize={11} fontWeight={700} fill="var(--color-primary-brown)">
            Nu. {money(points[points.length - 1].total)}
          </text>
        )}
      </svg>

      {hovered != null && points[hovered] && (
        <div
          className="chart-tooltip"
          style={{
            left: `${(points[hovered].x / width) * 100}%`,
            top: `${(points[hovered].y / height) * 100}%`,
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 4 }}>
            {points[hovered].weekStart.length === 7
              ? new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(new Date(points[hovered].weekStart + '-01T00:00:00'))
              : `Week of ${fmtShort(points[hovered].weekStart)}`}
          </div>
          <div>Labour: Nu. {money(points[hovered].lc)}</div>
          <div>Material: Nu. {money(points[hovered].mc)}</div>
          <div style={{ fontWeight: 700 }}>Total: Nu. {money(points[hovered].total)}</div>
        </div>
      )}
    </div>
  );
}

const cell = (n: number) => (Math.round(n) === 0 ? '—' : money(n));

function TopSites({ rows, names }: { rows: TopSite[]; names: Map<string, string> }) {
  const max = Math.max(1, ...rows.map((r) => r.total));
  return (
    <div className="top-sites">
      {rows.map((r, i) => (
        <div key={i} className="top-site-row">
          <span className="top-site-rank">{i + 1}</span>
          <div className="top-site-text">
            <div style={{ fontWeight: 650 }}>
              {r.siteLocation || 'Site not set'} <span className="meta">· {names.get(r.orgNodeId) ?? ''}</span>
            </div>
            <div className="meta top-site-desc" title={r.description}>
              {r.description || 'No work description'}
            </div>
            <div className="top-site-bar">
              <div style={{ width: `${(r.total / max) * 100}%` }} />
            </div>
          </div>
          <strong className="top-site-amount">Nu. {money(r.total)}</strong>
        </div>
      ))}
    </div>
  );
}

/**
 * One table for the whole statement: divisions → sections → units → their
 * sites. Starts collapsed to the top level so it reads at a glance; open a
 * row to drill down, or search a site / work item to jump straight to it.
 */
function ExpenseStatement({
  tree,
  title,
  word,
  colorMap,
  emptyText,
}: {
  tree: ExpenseNode[];
  title: string;
  word: string;
  colorMap: Record<string, string>;
  emptyText: string;
}) {
  // Top level starts open so its sections show straight away; deeper levels on click.
  const topIds = tree.map((n) => n.id).join(',');
  const [open, setOpen] = useState<Set<string>>(() => new Set(tree.map((n) => n.id)));
  useEffect(() => {
    setOpen(new Set(topIds ? topIds.split(',') : []));
  }, [topIds]);
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const grand = tree.reduce((s, n) => s + n.rollupTotal.total, 0);

  const allIds: string[] = [];
  const collect = (n: ExpenseNode) => {
    allIds.push(n.id);
    n.children.forEach(collect);
  };
  tree.forEach(collect);

  // While searching: keep only matching site rows and the branches above them, all open.
  const filter = (n: ExpenseNode): ExpenseNode | null => {
    if (!q) return n;
    const nameHit = n.name.toLowerCase().includes(q);
    const ownRows = nameHit ? n.ownRows : n.ownRows.filter((r) => `${r.siteLocation} ${r.description}`.toLowerCase().includes(q));
    const children = n.children.map(filter).filter((c): c is ExpenseNode => !!c);
    if (!ownRows.length && !children.length) return null;
    return { ...n, ownRows, children };
  };
  const shown = tree.map(filter).filter((n): n is ExpenseNode => !!n);
  const isOpen = (id: string) => !!q || open.has(id);
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  const rows: JSX.Element[] = [];
  const walk = (n: ExpenseNode, depth: number, rootColor?: string) => {
    const color = colorMap[n.id] || rootColor || FALLBACK_COLOR;
    const expandable = n.ownRows.length > 0 || n.children.length > 0;
    const o = isOpen(n.id);
    const sites = n.ownRows.length;
    rows.push(
      <tr key={n.id} className={`stmt-node stmt-depth-${Math.min(depth, 3)}`} onClick={() => expandable && toggle(n.id)} style={{ cursor: expandable ? 'pointer' : 'default' }}>
        <td style={{ paddingLeft: 12 + depth * 22 }}>
          <span className="stmt-caret">{expandable ? (o ? '▾' : '▸') : ''}</span>
          <span className="stmt-dot" style={{ background: color }} />
          <strong>{n.name}</strong>
          <span className="meta" style={{ marginLeft: 6 }}>
            {n.type.toLowerCase()}
            {sites > 0 && ` · ${sites} site${sites === 1 ? '' : 's'}`}
          </span>
        </td>
        <td className="num">{cell(n.rollupTotal.lc)}</td>
        <td className="num">{cell(n.rollupTotal.mc)}</td>
        <td className="num">
          <strong>{money(n.rollupTotal.total)}</strong>
        </td>
        <td className="stmt-share">
          <div className="stmt-share-bar">
            <div style={{ width: `${grand ? (n.rollupTotal.total / grand) * 100 : 0}%`, background: color }} />
          </div>
          <span>{grand ? Math.round((n.rollupTotal.total / grand) * 100) : 0}%</span>
        </td>
      </tr>
    );
    if (!o) return;
    n.ownRows.forEach((r, i) =>
      rows.push(
        <tr key={`${n.id}-r${i}`} className="stmt-site">
          <td style={{ paddingLeft: 12 + (depth + 1) * 22 + 18 }}>
            <div style={{ fontWeight: 600 }}>{r.siteLocation || <span className="meta">Site not set</span>}</div>
            <div className="stmt-desc">{r.description || <span className="meta">No work description</span>}</div>
          </td>
          <td className="num">{cell(r.lc)}</td>
          <td className="num">{cell(r.mc)}</td>
          <td className="num">{money(r.total)}</td>
          <td />
        </tr>
      )
    );
    n.children.forEach((c) => walk(c, depth + 1, color));
  };
  shown.forEach((n) => walk(n, 0));

  return (
    <div className="card" style={{ marginTop: 18, padding: 0 }}>
      <div className="stmt-head">
        <h3 style={{ margin: 0 }}>{title}</h3>
        <span style={{ flex: 1 }} />
        <input type="search" placeholder="Search site or work…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ maxWidth: 240 }} />
        <button className="btn btn-secondary" type="button" onClick={() => setOpen(new Set(allIds))}>
          Expand all
        </button>
        <button className="btn btn-secondary" type="button" onClick={() => setOpen(new Set())}>
          Collapse all
        </button>
      </div>
      {tree.length === 0 ? (
        <p className="meta" style={{ padding: '0 16px 16px' }}>
          {emptyText}
        </p>
      ) : (
        <div className="table-scroll">
          <table className="plan-table stmt-table">
            <thead>
              <tr>
                <th>Division / Section / Unit · Site &amp; work</th>
                <th className="num">Labour</th>
                <th className="num">Material</th>
                <th className="num">Total</th>
                <th style={{ width: 150 }}>Share</th>
              </tr>
            </thead>
            <tbody>
              {rows}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={5} className="meta">
                    Nothing matches “{search}”.
                  </td>
                </tr>
              )}
              <tr className="stmt-total">
                <td>Total expense ({word})</td>
                <td className="num">{money(tree.reduce((s, n) => s + n.rollupTotal.lc, 0))}</td>
                <td className="num">{money(tree.reduce((s, n) => s + n.rollupTotal.mc, 0))}</td>
                <td className="num">{money(grand)}</td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
