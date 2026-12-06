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
  const spendRows = !data
    ? []
    : !scoped
      ? data.tree.map((n) => ({ id: n.id, label: n.name, sub: n.type, value: n.rollupTotal.total }))
      : data.tree.flatMap((root) =>
          root.children.length === 0
            ? [{ id: root.id, label: root.name, sub: root.type, value: root.rollupTotal.total }]
            : [
                ...(root.ownRows.length > 0
                  ? [{ id: `${root.id}-own`, label: root.name, sub: 'own work', value: root.ownTotal.total }]
                  : []),
                ...root.children.map((c) => ({ id: c.id, label: c.name, sub: c.type, value: c.rollupTotal.total })),
              ]
        );
  const divisionRows = [...spendRows].sort((a, b) => b.value - a.value);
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
            <StatTile label={`Total Expense (${word})`} value={data.companyTotals.total} color="var(--color-primary-brown)" />
            <StatTile label="Labour Cost" value={data.companyTotals.lc} color={LC_COLOR} />
            <StatTile label="Material Cost" value={data.companyTotals.mc} color={MC_COLOR} />
          </div>

          <div className="dashboard-grid">
            <div className="card chart-card" style={{ flex: '2 1 520px' }}>
              <h3>Total Expense Trend {period === 'week' ? '(last 8 weeks)' : period === 'month' ? '(last 12 months)' : `(${year}, by month)`}</h3>
              <TrendChart weeks={data.trend} />
            </div>
            <div className="card chart-card" style={{ flex: '1 1 320px' }}>
              <h3>Labour vs Material</h3>
              <SplitBar lc={data.companyTotals.lc} mc={data.companyTotals.mc} />
            </div>
          </div>

          <div className="dashboard-grid">
            {showSpendChart && (
              <div className="card chart-card" style={{ flex: '1 1 480px' }}>
                <h3>{scoped ? 'Spend by Section / Unit' : 'Spend by Division / Section'}</h3>
                {divisionRows.length === 0 ? (
                  <p className="meta">No expense recorded {word}.</p>
                ) : (
                  <HBarChart
                    items={divisionRows.map((n) => ({
                      ...n,
                      color: colorMap[n.id.replace(/-own$/, '')] || FALLBACK_COLOR,
                    }))}
                  />
                )}
              </div>
            )}
            <div className="card chart-card" style={{ flex: '1 1 480px' }}>
              <h3>Top Spending Sites/Work Items</h3>
              {data.topSites.length === 0 ? (
                <p className="meta">No expense recorded {word}.</p>
              ) : (
                <HBarChart
                  items={data.topSites.map((s, i) => ({
                    id: `${s.orgNodeId}-${i}`,
                    label: s.siteLocation || '(no site)',
                    sub: s.description || undefined,
                    value: s.total,
                    color: LC_COLOR,
                  }))}
                />
              )}
            </div>
          </div>

          <h2 style={{ marginTop: 28 }}>{period === 'week' ? 'Weekly' : period === 'month' ? 'Monthly' : 'Yearly'} Expense Statement</h2>
          {data.tree.length === 0 ? (
            <p style={{ color: 'var(--text-muted)' }}>No expense recorded {scoped ? `for ${scopeNames}` : 'for any unit'} {word}.</p>
          ) : (
            data.tree.map((node) => <ExpenseNodeBlock key={node.id} node={node} depth={0} colorMap={colorMap} word={word} />)
          )}
        </>
      )}
    </div>
  );
}

function StatTile({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="stat-tile">
      <div className="stat-tile-label">{label}</div>
      <div className="stat-tile-value" style={{ color }}>
        Nu. {money(value)}
      </div>
    </div>
  );
}

function SplitBar({ lc, mc }: { lc: number; mc: number }) {
  const total = lc + mc;
  const pctLc = total > 0 ? (lc / total) * 100 : 50;
  const pctMc = total > 0 ? (mc / total) * 100 : 50;
  return (
    <div>
      <div className="split-bar">
        {pctLc > 0 && <div className="split-bar-seg" style={{ width: `${pctLc}%`, background: LC_COLOR }} />}
        {pctMc > 0 && <div className="split-bar-seg" style={{ width: `${pctMc}%`, background: MC_COLOR }} />}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 13 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className="legend-dot" style={{ background: LC_COLOR }} />
          Labour — Nu. {money(lc)} ({pctLc.toFixed(0)}%)
        </span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className="legend-dot" style={{ background: MC_COLOR }} />
          Material — Nu. {money(mc)} ({pctMc.toFixed(0)}%)
        </span>
      </div>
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

function ExpenseNodeBlock({ node, depth, colorMap, word }: { node: ExpenseNode; depth: number; colorMap: Record<string, string>; word: string }) {
  const [open, setOpen] = useState(true);
  const color = colorMap[node.id];
  const hasOwn = node.ownRows.length > 0;
  const hasChildren = node.children.length > 0;

  return (
    <div className="node-block" style={{ marginLeft: depth * 22, borderLeftColor: color || 'var(--color-warm-gold)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button className="icon-btn" type="button" onClick={() => setOpen((o) => !o)} title={open ? 'Collapse' : 'Expand'}>
            {open ? '−' : '+'}
          </button>
          {color && <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: '50%', background: color }} />}
          <h4 style={{ margin: 0 }}>
            {node.name} <span className="meta">({node.type})</span>
          </h4>
        </div>
        <div style={{ textAlign: 'right', fontSize: 13 }}>
          <strong>Nu. {money(node.rollupTotal.total)}</strong>
          {hasChildren && <div className="meta">incl. units below</div>}
        </div>
      </div>

      {open && (
        <>
          {hasOwn && (
            <div className="table-scroll" style={{ marginTop: 10 }}>
              <table className="plan-table">
                <thead>
                  <tr>
                    <th>Site Location</th>
                    <th>Work Description</th>
                    <th>Labour Cost</th>
                    <th>Material Cost</th>
                    <th>Total Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {node.ownRows.map((r, i) => (
                    <tr key={i}>
                      <td>{r.siteLocation || <span className="meta">—</span>}</td>
                      <td>{r.description || <span className="meta">—</span>}</td>
                      <td>{money(r.lc)}</td>
                      <td>{money(r.mc)}</td>
                      <td>{money(r.total)}</td>
                    </tr>
                  ))}
                  <tr style={{ fontWeight: 700 }}>
                    <td colSpan={2}>Total Expense Amount (this unit, {word})</td>
                    <td>{money(node.ownTotal.lc)}</td>
                    <td>{money(node.ownTotal.mc)}</td>
                    <td>{money(node.ownTotal.total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {node.children.map((child) => (
            <ExpenseNodeBlock key={child.id} node={child} depth={depth + 1} colorMap={colorMap} word={word} />
          ))}
        </>
      )}
    </div>
  );
}
