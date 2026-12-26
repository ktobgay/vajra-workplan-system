'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DateField } from '@/components/DateField';
import { WEEKLY_STATUSES, daysBetween, formatDay, isoDay, weeklyStatusLabel } from '@/lib/weeklyPlanShared';

type Node = { id: string; name: string; type: string; parentId: string | null };
type Item = {
  id: string;
  order: number;
  projectId: string | null;
  topicId: string | null;
  workName: string | null;
  code: string;
  description: string;
  quantity: number | null;
  unit: string | null;
  rate: number | null;
  sectionId: string | null;
  startDate: string | null;
  endDate: string | null;
  remarks: string | null;
  status: string;
  statusSetAt: string | null;
  cellId: string | null;
  plannedWorkers: number | null;
  sectionRemarks: string | null;
  addedBySection: boolean;
  project: { id: string; name: string } | null;
  topic: { id: string; name: string } | null;
  section: { id: string; name: string; type: string } | null;
  cell: { id: string; name: string } | null;
  _count: { dailyItems: number };
};
type Plan = {
  id: string;
  weekStart: string;
  weekEnd: string;
  title: string | null;
  status: 'DRAFT' | 'PUBLISHED';
  ownerNodeId: string | null;
  items: Item[];
  canManage: boolean;
  canEdit: boolean;
  myNodeIds: string[];
  nodes: Node[];
  sectionPlans: { id: string; weekStart: string; weekEnd: string; title: string | null; status: 'DRAFT' | 'PUBLISHED'; ownerNodeId: string; items: Item[] }[];
};
type ProjectRow = { id: string; name: string };
type TopicRow = { id: string; name: string; projectId: string };

const siteName = (i: Pick<Item, 'topic' | 'project' | 'workName'>) =>
  i.topic && i.project ? `${i.project.name} — ${i.topic.name}` : i.topic?.name || i.project?.name || i.workName || 'No project';
const siteKey = (i: Pick<Item, 'topicId' | 'projectId' | 'workName'>) => i.topicId || i.projectId || `w:${i.workName || ''}`;
const num = (n: number | null) => (n == null ? '' : String(n));

/** Nodes in tree order, with their depth. */
function flattenNodes(nodes: Node[]): (Node & { depth: number })[] {
  const byParent = new Map<string | null, Node[]>();
  for (const n of nodes) {
    const k = n.parentId && nodes.some((x) => x.id === n.parentId) ? n.parentId : null;
    byParent.set(k, [...(byParent.get(k) || []), n]);
  }
  const out: (Node & { depth: number })[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const n of byParent.get(parent) || []) {
      out.push({ ...n, depth });
      walk(n.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

function descendantsOf(nodes: Node[], id: string): Node[] {
  const out: Node[] = [];
  const walk = (pid: string) => {
    for (const n of nodes.filter((x) => x.parentId === pid)) {
      out.push(n);
      walk(n.id);
    }
  };
  walk(id);
  return out;
}

function StatusTag({ status }: { status: string }) {
  return <span className={`wk-status wk-status-${status}`}>{weeklyStatusLabel(status)}</span>;
}

/** The status the section sent back; nothing until they send one. */
function SentStatus({ item }: { item: Pick<Item, 'status' | 'statusSetAt'> }) {
  return item.statusSetAt ? <StatusTag status={item.status} /> : <span className="meta">—</span>;
}

// ---------------------------------------------------------------------------
// Add / edit form for one item (PC: everything; section head: their own items)
// ---------------------------------------------------------------------------

type FormValues = {
  site: string; // 'p:<projectId>' | 't:<topicId>' | ''
  workName: string;
  code: string;
  description: string;
  quantity: string;
  unit: string;
  rate: string;
  target: string; // a section id, or 'u:<unitId>' for one of the planner's own units
  startDate: string;
  endDate: string;
  remarks: string;
};

const emptyForm = (over: Partial<FormValues> = {}): FormValues => ({
  site: '',
  workName: '',
  code: '',
  description: '',
  quantity: '',
  unit: '',
  rate: '',
  target: '',
  startDate: '',
  endDate: '',
  remarks: '',
  ...over,
});

const formFromItem = (i: Item, ownerNodeId: string | null = null): FormValues => ({
  site: i.topicId ? `t:${i.topicId}` : i.projectId ? `p:${i.projectId}` : '',
  workName: i.workName || '',
  code: i.code,
  description: i.description,
  quantity: num(i.quantity),
  unit: i.unit || '',
  rate: num(i.rate),
  target: ownerNodeId && i.sectionId === ownerNodeId && i.cellId ? `u:${i.cellId}` : i.sectionId || '',
  startDate: isoDay(i.startDate),
  endDate: isoDay(i.endDate),
  remarks: i.remarks || '',
});

function toBody(v: FormValues, topics: TopicRow[], ownerNodeId: string | null = null) {
  const unit = v.target.startsWith('u:') ? v.target.slice(2) : null;
  const topic = v.site.startsWith('t:') ? topics.find((t) => t.id === v.site.slice(2)) : null;
  return {
    projectId: topic ? topic.projectId : v.site.startsWith('p:') ? v.site.slice(2) : null,
    topicId: topic ? topic.id : null,
    workName: v.site ? null : v.workName,
    code: v.code,
    description: v.description,
    quantity: v.quantity,
    unit: v.unit,
    rate: v.rate,
    sectionId: unit ? ownerNodeId : v.target || null,
    // A section's own plan can give an item straight to one of its units.
    ...(ownerNodeId ? { cellId: unit } : {}),
    startDate: v.startDate,
    endDate: v.endDate,
    remarks: v.remarks,
  };
}

function SitePicker({ value, onChange, projects, topics }: { value: string; onChange: (v: string) => void; projects: ProjectRow[]; topics: TopicRow[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">— Select project —</option>
      {projects.map((p) => (
        <optgroup key={p.id} label={p.name}>
          <option value={`p:${p.id}`}>{p.name}</option>
          {topics
            .filter((t) => t.projectId === p.id)
            .map((t) => (
              <option key={t.id} value={`t:${t.id}`}>
                {p.name} — {t.name}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

function ItemForm({
  initial,
  mode,
  sectionOptions,
  unitOptions = [],
  projects,
  topics,
  submitLabel,
  onSubmit,
  onCancel,
  cancelLabel = 'Cancel',
  keepOpen = false,
}: {
  initial: FormValues;
  mode: 'pc' | 'section';
  sectionOptions: Node[];
  /** The planner's own units, when a section head plans for their section. */
  unitOptions?: Node[];
  projects: ProjectRow[];
  topics: TopicRow[];
  submitLabel: string;
  onSubmit: (v: FormValues) => Promise<boolean>;
  onCancel?: () => void;
  cancelLabel?: string;
  /** Stay open after adding, ready for the next item. */
  keepOpen?: boolean;
}) {
  const [v, setV] = useState<FormValues>(initial);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<FormValues>) => setV((cur) => ({ ...cur, ...patch }));
  const days = daysBetween(v.startDate, v.endDate);
  const needsSite = mode === 'pc' && !v.site;

  return (
    <div className="wk-form">
      <div className="wk-form-grid">
        <div className="field">
          <label>Project{mode === 'section' ? ' (or name of work)' : ''}</label>
          <SitePicker value={v.site} onChange={(site) => set({ site })} projects={projects} topics={topics} />
          {mode === 'section' && !v.site && (
            <input style={{ marginTop: 6 }} value={v.workName} placeholder='Name of work, e.g. "Carpentry shed"' onChange={(e) => set({ workName: e.target.value })} />
          )}
        </div>
        <div className="field">
          <label>Code</label>
          <input value={v.code} placeholder="Automatic" onChange={(e) => set({ code: e.target.value })} />
        </div>
        <div className="field wk-span-2">
          <label>Description of work</label>
          <input value={v.description} placeholder="e.g. Stirrup (200x200) 8mm" onChange={(e) => set({ description: e.target.value })} />
        </div>
        <div className="field">
          <label>Qty</label>
          <input inputMode="decimal" value={v.quantity} onChange={(e) => set({ quantity: e.target.value })} />
        </div>
        <div className="field">
          <label>Units</label>
          <input value={v.unit} placeholder="nos, cum, sqm, m…" onChange={(e) => set({ unit: e.target.value })} />
        </div>
        <div className="field">
          <label>Rate</label>
          <input inputMode="decimal" value={v.rate} onChange={(e) => set({ rate: e.target.value })} />
        </div>
        <div className="field">
          <label>{unitOptions.length ? 'Section / our unit' : 'Section'}</label>
          <select value={v.target} onChange={(e) => set({ target: e.target.value })}>
            <option value="">— Select section —</option>
            <optgroup label="Sections">
              {sectionOptions.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </optgroup>
            {unitOptions.length > 0 && (
              <optgroup label="Our units">
                {unitOptions.map((n) => (
                  <option key={n.id} value={`u:${n.id}`}>
                    {n.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
        <div className="field">
          <label>Start date</label>
          <DateField value={v.startDate} clearable onChange={(startDate) => set({ startDate, endDate: v.endDate && v.endDate < startDate ? startDate : v.endDate })} />
        </div>
        <div className="field">
          <label>End date</label>
          <DateField value={v.endDate} clearable min={v.startDate || undefined} onChange={(endDate) => set({ endDate })} />
        </div>
        <div className="field">
          <label>Days</label>
          <input value={days == null ? '' : String(days)} readOnly placeholder="From the dates" />
        </div>
        <div className="field wk-span-2">
          <label>Remarks</label>
          <input value={v.remarks} onChange={(e) => set({ remarks: e.target.value })} />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !v.description.trim() || needsSite || !v.target || (mode === 'section' && !v.site && !v.workName.trim())}
          onClick={async () => {
            setBusy(true);
            const ok = await onSubmit(v);
            setBusy(false);
            if (ok && keepOpen) {
              // Keep project, section and dates for the next item.
              setV(emptyForm({ site: v.site, workName: v.workName, target: v.target, startDate: v.startDate, endDate: v.endDate }));
            }
          }}
        >
          {busy ? 'Saving…' : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            {cancelLabel}
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Section view row — cell, planned workers, status and remarks back to the PC
// ---------------------------------------------------------------------------

function SectionRow({
  item,
  sl,
  cellOptions,
  canSetCell,
  canEdit,
  onSave,
  onEditOwn,
}: {
  item: Item;
  sl: number;
  cellOptions: Node[];
  canSetCell: boolean;
  canEdit: boolean;
  onSave: (patch: Record<string, unknown>) => Promise<boolean>;
  onEditOwn?: () => void;
}) {
  const [workers, setWorkers] = useState(num(item.plannedWorkers));
  const [remarks, setRemarks] = useState(item.sectionRemarks || '');
  useEffect(() => setWorkers(num(item.plannedWorkers)), [item.plannedWorkers]);
  useEffect(() => setRemarks(item.sectionRemarks || ''), [item.sectionRemarks]);
  const days = daysBetween(item.startDate, item.endDate);

  return (
    <tr>
      <td>{sl}</td>
      <td>{siteName(item)}</td>
      <td style={{ whiteSpace: 'nowrap' }}>{item.code}</td>
      <td>
        {item.description}
        {item.remarks && <div className="meta">PC: {item.remarks}</div>}
        {item.addedBySection && <div className="meta">Added by the section</div>}
        {onEditOwn && (
          <button type="button" className="link-btn" onClick={onEditOwn}>
            Edit
          </button>
        )}
      </td>
      <td>{num(item.quantity)}</td>
      <td>{item.unit}</td>
      <td>
        {canSetCell ? (
          <select value={item.cellId || ''} onChange={(e) => onSave({ cellId: e.target.value || null })}>
            <option value="">— Pick unit —</option>
            {cellOptions.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        ) : (
          item.cell?.name || <span className="meta">—</span>
        )}
      </td>
      <td title={item.startDate ? `${formatDay(item.startDate)} – ${formatDay(item.endDate)}` : undefined}>{days ?? ''}</td>
      <td>
        {canEdit ? (
          <input
            className="wk-num-input"
            inputMode="numeric"
            value={workers}
            onChange={(e) => setWorkers(e.target.value.replace(/[^\d]/g, ''))}
            onBlur={() => {
              if (workers !== num(item.plannedWorkers)) onSave({ plannedWorkers: workers });
            }}
          />
        ) : (
          num(item.plannedWorkers)
        )}
      </td>
      <td>
        {canEdit ? (
          <select value={item.statusSetAt ? item.status : ''} onChange={(e) => e.target.value && onSave({ status: e.target.value })}>
            {!item.statusSetAt && <option value="">— Send status —</option>}
            {WEEKLY_STATUSES.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        ) : (
          <SentStatus item={item} />
        )}
      </td>
      <td>
        {canEdit ? (
          <input
            value={remarks}
            placeholder="Stage reached, problems…"
            onChange={(e) => setRemarks(e.target.value)}
            onBlur={() => {
              if (remarks !== (item.sectionRemarks || '')) onSave({ sectionRemarks: remarks });
            }}
          />
        ) : (
          item.sectionRemarks
        )}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function WeeklyPlanPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [topics, setTopics] = useState<TopicRow[]>([]);
  // plan = the planner's table (with the sections' plans in a card on a PC plan);
  // mine = the items given to my sections/units (cell, workers, status back).
  const [view, setView] = useState<'plan' | 'mine' | null>(null);
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addingFor, setAddingFor] = useState<string | null>(null);
  const [sectionFilter, setSectionFilter] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await fetch(`/api/weekly-plans/${params.id}`);
    if (!res.ok) {
      setNotFound(true);
      return;
    }
    const d: Plan = await res.json();
    setPlan(d);
    setView((v) => v ?? (d.canEdit || d.canManage ? 'plan' : 'mine'));
  }, [params.id]);

  useEffect(() => {
    load();
    fetch('/api/projects?activeOnly=1')
      .then((r) => r.json())
      .then((d) => setProjects(Array.isArray(d) ? d : []));
    fetch('/api/topics?activeOnly=1')
      .then((r) => r.json())
      .then((d) => setTopics(Array.isArray(d) ? d : []));
  }, [load]);

  const flatNodes = useMemo(() => flattenNodes(plan?.nodes || []), [plan?.nodes]);

  async function call(url: string, method: string, body?: unknown): Promise<any | null> {
    setError('');
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(d.error || 'Something went wrong.');
      return null;
    }
    return d;
  }

  if (notFound) return <div className="card">This weekly plan isn&apos;t there, or hasn&apos;t been sent to the sections yet.</div>;
  if (!plan || !view) return <p>Loading…</p>;

  const sent = plan.status === 'PUBLISHED';
  const mine = new Set(plan.myNodeIds);
  const owner = plan.ownerNodeId;
  const ownerName = owner ? plan.nodes.find((n) => n.id === owner)?.name ?? 'A section' : null;
  const nodeName = (id: string | null) => (id ? plan.nodes.find((n) => n.id === id)?.name ?? '' : '');
  // Items go to one of the sections (the six SECTION nodes); a section's plan can also go straight to its own units.
  const sections = flatNodes.filter((n) => n.type === 'SECTION');
  const ownUnits = owner && plan.canEdit ? descendantsOf(plan.nodes, owner) : [];
  const itemUrl = (id: string) => `/api/weekly-plans/${plan.id}/items/${id}`;
  const saveItem = async (id: string, patch: Record<string, unknown>) => {
    const d = await call(itemUrl(id), 'PATCH', patch);
    if (d) await load();
    return !!d;
  };
  const addItem = async (body: Record<string, unknown>) => {
    const d = await call(`/api/weekly-plans/${plan.id}/items`, 'POST', body);
    if (d) await load();
    return !!d;
  };
  const deleteItem = async (it: Item) => {
    const used = it._count.dailyItems > 0 ? ` It is already used in ${it._count.dailyItems} daily plan item(s); those stay but lose the link.` : '';
    if (!confirm(`Delete "${it.description}"?${used}`)) return;
    if (await call(itemUrl(it.id), 'DELETE')) await load();
  };

  // ---- Plan view: items grouped by project, numbered like the sheet ----
  const groups: { key: string; name: string; items: Item[] }[] = [];
  for (const it of plan.items) {
    const k = siteKey(it);
    let g = groups.find((x) => x.key === k);
    if (!g) {
      g = { key: k, name: siteName(it), items: [] };
      groups.push(g);
    }
    g.items.push(it);
  }

  // ---- "Our work" view: items given to my sections, grouped by section ----
  const myItems = plan.items.filter((i) => (i.sectionId && mine.has(i.sectionId)) || (i.cellId && mine.has(i.cellId)));
  const respondItems = plan.canEdit || plan.canManage ? myItems : plan.items;
  const sectionIds = Array.from(new Set(respondItems.map((i) => i.sectionId || '')));
  const sectionGroups = sectionIds
    .map((id) => ({
      id,
      node: plan.nodes.find((n) => n.id === id) || null,
      items: respondItems.filter((i) => (i.sectionId || '') === id),
    }))
    .sort((a, b) => flatNodes.findIndex((n) => n.id === a.id) - flatNodes.findIndex((n) => n.id === b.id))
    .filter((g) => !sectionFilter || g.id === sectionFilter);
  const myAddableSections = sections.filter((n) => mine.has(n.id));
  // Heads add their own work in their section's plan, not in the PC's.
  const emptyMySections = owner && sent && !plan.canEdit ? myAddableSections.filter((n) => !sectionIds.includes(n.id)) : [];

  const PLAN_COLS = 15;
  const showToggle = plan.canEdit && !!owner;

  return (
    <div>
      <div className="top-actions">
        <div>
          <h1>
            Weekly Plan · {formatDay(plan.weekStart)} – {formatDay(plan.weekEnd)}
          </h1>
          <div className="meta" style={{ marginTop: 4 }}>
            {ownerName ? `Planned by ${ownerName} · ` : 'Project Coordinator · '}
            {plan.title ? `${plan.title} · ` : ''}
            {plan.items.length} work item{plan.items.length === 1 ? '' : 's'} · <span className={`tag ${sent ? 'tag-published' : 'tag-draft'}`}>{sent ? 'SENT TO SECTIONS' : 'DRAFT'}</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {plan.canEdit && (
            <>
              <button
                type="button"
                className={sent ? 'btn btn-secondary' : 'btn btn-primary'}
                onClick={async () => {
                  if (!sent && plan.items.some((i) => !i.sectionId) && !confirm('Some items have no section yet, so no section will see them. Send anyway?')) return;
                  if (await call(`/api/weekly-plans/${plan.id}`, 'PATCH', { status: sent ? 'DRAFT' : 'PUBLISHED' })) await load();
                }}
              >
                {sent ? 'Take back to draft' : 'Send to sections'}
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={async () => {
                  if (!confirm('Delete this weekly plan and all its items? Daily plan items picked from it stay, without the link.')) return;
                  if (await call(`/api/weekly-plans/${plan.id}`, 'DELETE')) router.push('/weekly-plans');
                }}
              >
                Delete
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <p style={{ color: '#b03434', fontSize: 13 }} role="alert">
          {error}
        </p>
      )}

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        {showToggle && (
          <div className="seg-toggle" role="tablist">
            <button type="button" className={view === 'plan' ? 'active' : ''} onClick={() => setView('plan')}>
              Our weekly plan
            </button>
            <button type="button" className={view === 'mine' ? 'active' : ''} onClick={() => setView('mine')}>
              Our units&apos; work
            </button>
          </div>
        )}
        {view === 'mine' && sectionIds.length > 1 && (
          <select value={sectionFilter} onChange={(e) => setSectionFilter(e.target.value)} style={{ width: 'auto' }}>
            <option value="">All sections</option>
            {sectionIds.map((id) => (
              <option key={id} value={id}>
                {plan.nodes.find((n) => n.id === id)?.name || 'No section yet'}
              </option>
            ))}
          </select>
        )}
      </div>

      {view === 'plan' && plan.canManage && !owner && (
        <div className="card">
          <h3 style={{ margin: '0 0 10px' }}>Sections</h3>
          <div className="wk-tiles">
            {sections.map((n) => {
              const own = plan.sectionPlans.filter((sp) => sp.ownerNodeId === n.id);
              if (own.length === 0) {
                return (
                  <div key={n.id} className="wk-tile wk-tile-empty">
                    <strong>{n.name}</strong>
                    <span className="meta">No plan yet</span>
                  </div>
                );
              }
              const count = own.reduce((t, sp) => t + sp.items.length, 0);
              const allSent = own.every((sp) => sp.status === 'PUBLISHED');
              const open = openSection === n.id;
              return (
                <button key={n.id} type="button" className={`wk-tile${open ? ' active' : ''}`} aria-expanded={open} onClick={() => setOpenSection(open ? null : n.id)}>
                  <strong>{n.name}</strong>
                  <span className="meta">
                    {count} item{count === 1 ? '' : 's'}
                    {own.length > 1 ? ` · ${own.length} plans` : ''}
                  </span>
                  <span className={`tag ${allSent ? 'tag-published' : 'tag-draft'}`}>{allSent ? 'SENT' : 'DRAFT'}</span>
                </button>
              );
            })}
          </div>
          {plan.sectionPlans.filter((sp) => sp.ownerNodeId === openSection).map((sp) => (
            <div className="wk-tile-detail" key={sp.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                <h3 style={{ margin: 0 }}>
                  {nodeName(sp.ownerNodeId) || 'A section'}
                  <span className="meta" style={{ fontWeight: 400 }}>
                    {' '}
                    · {formatDay(sp.weekStart)} – {formatDay(sp.weekEnd)}
                    {sp.title ? ` · ${sp.title}` : ''}
                  </span>
                </h3>
                <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span className={`tag ${sp.status === 'PUBLISHED' ? 'tag-published' : 'tag-draft'}`}>{sp.status === 'PUBLISHED' ? 'SENT' : 'DRAFT'}</span>
                  <a className="link-btn" href={`/weekly-plans/${sp.id}`}>
                    Open
                  </a>
                </span>
              </div>
              {sp.items.length === 0 ? (
                <p className="meta">No work items yet.</p>
              ) : (
                <div className="table-scroll">
                  <table className="plan-table wk-table">
                    <thead>
                      <tr>
                        <th>Sl.no</th>
                        <th>Project</th>
                        <th>Code</th>
                        <th>Description of work</th>
                        <th>Qty.</th>
                        <th>Units</th>
                        <th>Given to</th>
                        <th>Days</th>
                        <th>Planned workers</th>
                        <th>Status</th>
                        <th>Remarks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sp.items.map((it, i) => (
                        <tr key={it.id}>
                          <td>{i + 1}</td>
                          <td>{siteName(it)}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>{it.code}</td>
                          <td>{it.description}</td>
                          <td>{num(it.quantity)}</td>
                          <td>{it.unit}</td>
                          <td>
                            {it.sectionId === sp.ownerNodeId ? it.cell?.name || 'Own section' : it.section?.name || '—'}
                            {it.sectionId !== sp.ownerNodeId && it.cell && <div className="meta">→ {it.cell.name}</div>}
                          </td>
                          <td>{daysBetween(it.startDate, it.endDate) ?? ''}</td>
                          <td>{num(it.plannedWorkers)}</td>
                          <td>
                            <SentStatus item={it} />
                          </td>
                          <td>
                            {it.remarks}
                            {it.sectionRemarks && <div className="meta">“{it.sectionRemarks}”</div>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {view === 'plan' && (
        <div className="card">
          {!plan.canEdit && owner && <p className="meta" style={{ marginTop: 0 }}>{ownerName}&apos;s own plan for the week (view only).</p>}
          {plan.items.length === 0 ? (
            <p className="meta">No work items yet.</p>
          ) : (
            <div className="table-scroll">
              <table className="plan-table wk-table">
                <thead>
                  <tr>
                    <th>Sl.no</th>
                    <th>Code</th>
                    <th>Description of work</th>
                    <th>Qty.</th>
                    <th>Units</th>
                    <th>Rate</th>
                    <th>Section</th>
                    <th>Start date</th>
                    <th>End date</th>
                    <th>Days</th>
                    <th>Remarks</th>
                    <th title="Shown once the section sends a status back">Status</th>
                    <th>From the section</th>
                    <th title="How many Daily Work Plan work items were picked from this weekly item">In daily plans</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g, gi) => (
                    <Fragment key={g.key}>
                      <tr className="wk-group-row">
                        <td>{gi + 1}</td>
                        <td colSpan={PLAN_COLS - 1}>
                          <strong>{g.name}</strong>
                        </td>
                      </tr>
                      {g.items.map((it) =>
                        editingId === it.id ? (
                          <tr key={it.id} className="row-editing">
                            <td colSpan={PLAN_COLS}>
                              <ItemForm
                                initial={formFromItem(it, owner)}
                                mode={it.addedBySection && !it.projectId ? 'section' : 'pc'}
                                sectionOptions={sections}
                                unitOptions={ownUnits}
                                projects={projects}
                                topics={topics}
                                submitLabel="Save"
                                onCancel={() => setEditingId(null)}
                                onSubmit={async (v) => {
                                  const ok = await saveItem(it.id, toBody(v, topics, owner));
                                  if (ok) setEditingId(null);
                                  return ok;
                                }}
                              />
                            </td>
                          </tr>
                        ) : (
                          <tr key={it.id}>
                            <td />
                            <td style={{ whiteSpace: 'nowrap' }}>{it.code}</td>
                            <td>{it.description}</td>
                            <td>{num(it.quantity)}</td>
                            <td>{it.unit}</td>
                            <td>{num(it.rate)}</td>
                            <td>
                              {it.section?.name || <span className="meta">—</span>}
                              {owner && it.sectionId === owner && it.cell && <div className="meta">→ {it.cell.name}</div>}
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}>{formatDay(it.startDate)}</td>
                            <td style={{ whiteSpace: 'nowrap' }}>{formatDay(it.endDate)}</td>
                            <td>{daysBetween(it.startDate, it.endDate) ?? ''}</td>
                            <td>{it.remarks}</td>
                            <td>
                              <SentStatus item={it} />
                            </td>
                            <td className="wk-feedback">
                              {it.cell && !(owner && it.sectionId === owner) && <div>Cell: {it.cell.name}</div>}
                              {it.plannedWorkers != null && <div>Workers: {it.plannedWorkers}</div>}
                              {it.sectionRemarks && <div>“{it.sectionRemarks}”</div>}
                              {it.addedBySection && <div className="meta">Added by the section</div>}
                            </td>
                            <td>{it._count.dailyItems || ''}</td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {plan.canEdit && (
                                <>
                                  <button type="button" className="link-btn" onClick={() => setEditingId(it.id)}>
                                    Edit
                                  </button>{' '}
                                  <button type="button" className="icon-btn" title="Delete this item" onClick={() => deleteItem(it)}>
                                    ×
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        )
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {plan.canEdit && !showAdd && (
            <button type="button" className="btn btn-primary" style={{ marginTop: 14 }} onClick={() => setShowAdd(true)}>
              + Add a work item
            </button>
          )}
          {plan.canEdit && showAdd && (
            <div style={{ marginTop: 14, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
              <h3 style={{ margin: '0 0 8px' }}>Add a work item</h3>
              <ItemForm
                initial={emptyForm()}
                mode="pc"
                sectionOptions={sections}
                unitOptions={ownUnits}
                projects={projects}
                topics={topics}
                submitLabel="+ Add item"
                cancelLabel="Close"
                keepOpen
                onCancel={() => setShowAdd(false)}
                onSubmit={(v) => addItem(toBody(v, topics, owner))}
              />
            </div>
          )}
        </div>
      )}

      {view === 'mine' && (
        <>
          {sectionGroups.length === 0 && emptyMySections.length === 0 && (
            <div className="card">{owner && plan.canEdit ? 'No items are given to your own units yet.' : 'No work items were given to your sections in this plan.'}</div>
          )}
          {sectionGroups.map((g) => {
            const headsSection = !!g.id && mine.has(g.id);
            // The cell is one of the units under the section (not the section itself).
            const cellOptions = g.id ? descendantsOf(plan.nodes, g.id) : [];
            const total = g.items.reduce((s, i) => s + (i.plannedWorkers || 0), 0);
            const canAddHere = !!owner && sent && headsSection && !plan.canEdit;
            return (
              <div className="card" key={g.id || 'none'}>
                <h3 style={{ margin: '0 0 10px' }}>{g.node?.name || 'No section yet'}</h3>
                <div className="table-scroll">
                  <table className="plan-table wk-table">
                    <thead>
                      <tr>
                        <th>Sl.no</th>
                        <th>Project</th>
                        <th>Code</th>
                        <th>Description of work</th>
                        <th>Qty.</th>
                        <th>Units</th>
                        <th>Cell</th>
                        <th>Days</th>
                        <th>Planned workers</th>
                        <th>Status</th>
                        <th>Remarks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.items.map((it, i) =>
                        editingId === it.id ? (
                          <tr key={it.id} className="row-editing">
                            <td colSpan={11}>
                              <ItemForm
                                initial={formFromItem(it)}
                                mode="section"
                                sectionOptions={myAddableSections}
                                projects={projects}
                                topics={topics}
                                submitLabel="Save"
                                onCancel={() => setEditingId(null)}
                                onSubmit={async (v) => {
                                  const ok = await saveItem(it.id, toBody(v, topics));
                                  if (ok) setEditingId(null);
                                  return ok;
                                }}
                              />
                              {it.addedBySection && (
                                <button type="button" className="btn btn-danger" style={{ marginTop: 8 }} onClick={() => deleteItem(it)}>
                                  Delete item
                                </button>
                              )}
                            </td>
                          </tr>
                        ) : (
                          <SectionRow
                            key={it.id}
                            item={it}
                            sl={i + 1}
                            cellOptions={cellOptions}
                            canSetCell={(plan.canEdit || (sent && headsSection)) && cellOptions.length > 0}
                            canEdit={plan.canEdit || (sent && (headsSection || (!!it.cellId && mine.has(it.cellId))))}
                            onSave={(patch) => saveItem(it.id, patch)}
                            onEditOwn={sent && headsSection && it.addedBySection && !plan.canEdit ? () => setEditingId(it.id) : undefined}
                          />
                        )
                      )}
                      <tr className="wk-total-row">
                        <td colSpan={8} style={{ textAlign: 'right' }}>
                          Total planned workers
                        </td>
                        <td>
                          <strong>{total}</strong>
                        </td>
                        <td colSpan={2} />
                      </tr>
                    </tbody>
                  </table>
                </div>
                {canAddHere &&
                  (addingFor === g.id ? (
                    <div style={{ marginTop: 12 }}>
                      <ItemForm
                        initial={emptyForm({ target: g.id })}
                        mode="section"
                        sectionOptions={myAddableSections}
                        projects={projects}
                        topics={topics}
                        submitLabel="+ Add item"
                        onCancel={() => setAddingFor(null)}
                        onSubmit={async (v) => {
                          const ok = await addItem(toBody(v, topics));
                          if (ok) setAddingFor(null);
                          return ok;
                        }}
                      />
                    </div>
                  ) : (
                    <button type="button" className="btn btn-secondary" style={{ marginTop: 10 }} onClick={() => setAddingFor(g.id)}>
                      + Add our own work item
                    </button>
                  ))}
              </div>
            );
          })}
          {emptyMySections.map((n) => (
            <div className="card" key={n.id}>
              <h3 style={{ margin: '0 0 10px' }}>{n.name}</h3>
              <p className="meta">This plan gives no items to this section.</p>
              {addingFor === n.id ? (
                <ItemForm
                  initial={emptyForm({ target: n.id })}
                  mode="section"
                  sectionOptions={myAddableSections}
                  projects={projects}
                  topics={topics}
                  submitLabel="+ Add item"
                  onCancel={() => setAddingFor(null)}
                  onSubmit={async (v) => {
                    const ok = await addItem(toBody(v, topics));
                    if (ok) setAddingFor(null);
                    return ok;
                  }}
                />
              ) : (
                <button type="button" className="btn btn-secondary" onClick={() => setAddingFor(n.id)}>
                  + Add our own work item
                </button>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
