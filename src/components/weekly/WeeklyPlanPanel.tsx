'use client';

import { Fragment, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { DateField } from '@/components/DateField';
import { DrawingsCell, DrawingsField, ResourcesCell, uploadDrawings } from '@/components/weekly/WeeklyExtras';
import { colorForName } from '@/lib/orgColors';
import { WEEKLY_STATUSES, daysBetween, formatDay, isoDay, weeklyStatusLabel, type WeeklyExtras } from '@/lib/weeklyPlanShared';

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
} & Partial<WeeklyExtras>;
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
};
export type ProjectRow = { id: string; name: string };
export type TopicRow = { id: string; name: string; projectId: string };

export const siteName = (i: Pick<Item, 'topic' | 'project' | 'workName'>) =>
  i.topic && i.project ? `${i.project.name} — ${i.topic.name}` : i.topic?.name || i.project?.name || i.workName || 'No project';
const siteKey = (i: Pick<Item, 'topicId' | 'projectId' | 'workName'>) => i.topicId || i.projectId || `w:${i.workName || ''}`;
/** Drawings, planned materials and vehicles are on VCSC-2 only. */
const useExtras = () => (useSession().data?.user as { site?: string } | undefined)?.site === 'vcsc2';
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

/** A section's name with its colour dot (`colorOf`: the section a unit belongs to). */
export function SectionName({ name, colorOf = name }: { name: string; colorOf?: string }) {
  const color = colorForName(colorOf);
  return (
    <>
      {color && <span className="wk-dot" style={{ background: color }} />}
      {name}
    </>
  );
}

export function StatusTag({ status }: { status: string }) {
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
  target: string; // a section id, or 'u:<unitId>' for a unit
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

/** `ownerNodeId`: set for a section's own plan. `unitPlan`: the plan is a unit's, which can name any unit. */
const formFromItem = (i: Item, ownerNodeId: string | null = null, unitPlan = false): FormValues => ({
  site: i.topicId ? `t:${i.topicId}` : i.projectId ? `p:${i.projectId}` : '',
  workName: i.workName || '',
  code: i.code,
  description: i.description,
  quantity: num(i.quantity),
  unit: i.unit || '',
  rate: num(i.rate),
  target: i.cellId && (unitPlan || (ownerNodeId && i.sectionId === ownerNodeId)) ? `u:${i.cellId}` : i.sectionId || '',
  startDate: isoDay(i.startDate),
  endDate: isoDay(i.endDate),
  remarks: i.remarks || '',
});

function toBody(v: FormValues, topics: TopicRow[], ownerNodeId: string | null = null, unitPlan = false) {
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
    // For a unit's plan the server files the item under the picked unit's section.
    sectionId: unit ? (unitPlan ? null : ownerNodeId) : v.target || null,
    // A section's own plan can give an item straight to one of its units, a unit's plan to any unit.
    ...(ownerNodeId || unitPlan ? { cellId: unit } : {}),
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

type TargetGroup = { label: string; options: { value: string; name: string }[] };

/** Where a unit's head can send work: their own unit, the units beside it, a section, then every other unit. */
function unitTargets(nodes: Node[], unitId: string): TargetGroup[] {
  const sectionOf = (id: string | null): Node | null => {
    const n = nodes.find((x) => x.id === id);
    return !n ? null : n.type === 'SECTION' ? n : sectionOf(n.parentId);
  };
  const tree = flattenNodes(nodes);
  const sections = tree.filter((n) => n.type === 'SECTION');
  const asUnits = (list: Node[]) => list.map((n) => ({ value: `u:${n.id}`, name: n.name }));
  const unitsIn = (id: string | null) => asUnits(tree.filter((n) => n.type === 'UNIT' && n.id !== unitId && (sectionOf(n.id)?.id ?? null) === id));
  const home = sectionOf(unitId);
  return [
    { label: 'Our unit', options: asUnits(nodes.filter((n) => n.id === unitId)) },
    ...(home ? [{ label: `Units of ${home.name}`, options: unitsIn(home.id) }] : []),
    { label: 'Sections (their head picks the unit)', options: sections.map((n) => ({ value: n.id, name: n.name })) },
    ...sections.filter((n) => n.id !== home?.id).map((n) => ({ label: `Units of ${n.name}`, options: unitsIn(n.id) })),
    { label: 'Other units', options: unitsIn(null) },
  ].filter((g) => g.options.length > 0);
}

function ItemForm({
  initial,
  mode,
  sectionOptions,
  unitOptions = [],
  targets,
  projects,
  topics,
  week,
  submitLabel,
  onSubmit,
  onCancel,
  cancelLabel = 'Cancel',
}: {
  initial: FormValues;
  mode: 'pc' | 'section';
  sectionOptions: { id: string; name: string }[];
  /** The planner's own units, when a section head plans for their section. */
  unitOptions?: Node[];
  /** For a unit's plan: where its head can send work, in groups. Replaces the two lists above. */
  targets?: TargetGroup[];
  projects: ProjectRow[];
  topics: TopicRow[];
  /** The plan's first and last day: item dates stay inside it. */
  week: { first: string; last: string };
  submitLabel: string;
  onSubmit: (v: FormValues, drawings: File[]) => Promise<boolean>;
  onCancel?: () => void;
  cancelLabel?: string;
}) {
  const [v, setV] = useState<FormValues>(initial);
  const extras = useExtras();
  const [drawings, setDrawings] = useState<File[]>([]);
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
        {targets ? (
          <div className="field">
            <label>Send to</label>
            <select value={v.target} onChange={(e) => set({ target: e.target.value })}>
              {targets.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        ) : (
          <div className="field">
            <label>{unitOptions.length ? 'Our unit / section' : 'Section'}</label>
            <select value={v.target} onChange={(e) => set({ target: e.target.value })}>
              <option value="">{unitOptions.length ? '— Select unit or section —' : '— Select section —'}</option>
              {unitOptions.length > 0 && (
                <optgroup label="Our units">
                  {unitOptions.map((n) => (
                    <option key={n.id} value={`u:${n.id}`}>
                      {n.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label={unitOptions.length ? 'Other sections' : 'Sections'}>
                {sectionOptions.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
        )}
        <div className="field">
          <label>Start date</label>
          <DateField value={v.startDate} clearable min={week.first} max={week.last} onChange={(startDate) => set({ startDate, endDate: v.endDate && v.endDate < startDate ? startDate : v.endDate })} />
        </div>
        <div className="field">
          <label>End date</label>
          <DateField value={v.endDate} clearable min={v.startDate > week.first ? v.startDate : week.first} max={week.last} onChange={(endDate) => set({ endDate })} />
        </div>
        <div className="field">
          <label>Days</label>
          <input value={days == null ? '' : String(days)} readOnly placeholder="From the dates" />
        </div>
        <div className="field wk-span-2">
          <label>Remarks</label>
          <input value={v.remarks} onChange={(e) => set({ remarks: e.target.value })} />
        </div>
        {extras && <DrawingsField files={drawings} onChange={setDrawings} />}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !v.description.trim() || needsSite || !v.target || (mode === 'section' && !v.site && !v.workName.trim())}
          onClick={async () => {
            setBusy(true);
            await onSubmit(v, drawings);
            setBusy(false);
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
// One section's work for the week: one card, one table
// ---------------------------------------------------------------------------

/** What the section sends back on an item (unit, workers, status, remarks), typed straight into the row. */
function useDraft(saved: string): [string, (v: string) => void] {
  const [v, setV] = useState(saved);
  useEffect(() => setV(saved), [saved]);
  return [v, setV];
}

function WorkRow({
  item,
  from,
  givenTo,
  units,
  canSetUnit,
  canRespond,
  showRate,
  extraCells,
  onSave,
  onEdit,
  onDelete,
}: {
  item: Item;
  from: string;
  givenTo: React.ReactNode;
  units: Node[];
  canSetUnit: boolean;
  canRespond: boolean;
  showRate: boolean;
  /** VCSC-2: the drawings, and the planned materials and vehicles. */
  extraCells: { drawings: React.ReactNode; resources: React.ReactNode } | null;
  onSave: (patch: Record<string, unknown>) => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const [workers, setWorkers] = useDraft(num(item.plannedWorkers));
  const [remarks, setRemarks] = useDraft(item.sectionRemarks || '');
  return (
    <tr>
      <td />
      <td style={{ whiteSpace: 'nowrap' }}>{item.code}</td>
      <td>
        {item.description}
        {item.addedBySection && <div className="meta">Added by the section</div>}
        {onEdit && (
          <div className="wk-row-actions">
            <button type="button" className="link-btn" onClick={onEdit}>
              Edit
            </button>
            <button type="button" className="link-btn wk-delete" title="Delete only this item" aria-label={`Delete ${item.description}`} onClick={onDelete}>
              × Delete
            </button>
          </div>
        )}
        {item._count.dailyItems > 0 && <div className="meta">In {item._count.dailyItems} daily plan{item._count.dailyItems === 1 ? '' : 's'}</div>}
      </td>
      <td style={{ maxWidth: 130 }}>{from}</td>
      <td>
        {canRespond ? (
          <select aria-label="Status" value={item.statusSetAt ? item.status : ''} onChange={(e) => e.target.value && onSave({ status: e.target.value })}>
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
      <td>{num(item.quantity)}</td>
      <td>{item.unit}</td>
      <td>{showRate ? num(item.rate) : ''}</td>
      <td>
        {canSetUnit ? (
          <select aria-label="Unit" value={item.cellId || ''} onChange={(e) => onSave({ cellId: e.target.value || null })}>
            <option value="">— Pick unit —</option>
            {units.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        ) : (
          givenTo
        )}
      </td>
      <td style={{ whiteSpace: 'nowrap' }}>{formatDay(item.startDate)}</td>
      <td style={{ whiteSpace: 'nowrap' }}>{formatDay(item.endDate)}</td>
      <td>{daysBetween(item.startDate, item.endDate) ?? ''}</td>
      <td>{item.remarks}</td>
      {extraCells && <td>{extraCells.drawings}</td>}
      <td>
        {canRespond ? (
          <input
            className="wk-num-input"
            aria-label="Planned workers"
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
      {extraCells && <td>{extraCells.resources}</td>}
      <td>
        {canRespond ? (
          <input
            aria-label="Section remarks"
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

async function send(url: string, method: string, body?: unknown): Promise<string | null> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  if (res?.ok) return null;
  const d = await res?.json().catch(() => null);
  return d?.error || 'Something went wrong.';
}

/** Adds an item, then its drawings. `added` is false only when the item itself wasn't saved. */
async function addItem(planId: string, body: unknown, drawings: File[]): Promise<{ added: boolean; error: string | null }> {
  const res = await fetch(`/api/weekly-plans/${planId}/items`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  const d = await res?.json().catch(() => null);
  if (!res?.ok || !d?.id) return { added: false, error: d?.error || 'Something went wrong.' };
  return { added: true, error: await uploadDrawings(`/api/weekly-plans/${planId}/items/${d.id}`, drawings) };
}

function ErrorLine({ text }: { text: string }) {
  return text ? (
    <p style={{ color: '#b03434', fontSize: 13 }} role="alert">
      {text}
    </p>
  ) : null;
}

type PlanHead = { id: string; status: 'DRAFT' | 'PUBLISHED'; itemCount: number };

/** Sent / draft tag with its Send button; an empty plan can be removed. */
function PlanButtons({ plan, tag, sendLabel = 'Send to sections', noSection = 0, onChanged, onError }: { plan: PlanHead; tag: string; sendLabel?: string; noSection?: number; onChanged: () => void; onError: (e: string) => void }) {
  const sent = plan.status === 'PUBLISHED';
  const run = async (method: string, body?: unknown) => {
    const err = await send(`/api/weekly-plans/${plan.id}`, method, body);
    onError(err ?? '');
    if (!err) onChanged();
  };
  return (
    <>
      <span className={`tag ${sent ? 'tag-published' : 'tag-draft'}`}>
        {tag} {sent ? 'SENT' : 'DRAFT'}
      </span>
      {plan.itemCount === 0 && (
        <button type="button" className="btn btn-secondary" onClick={() => run('DELETE')}>
          Remove empty plan
        </button>
      )}
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => {
          if (!sent && noSection > 0 && !confirm('Some items have no section yet, so no section will see them. Send anyway?')) return;
          run('PATCH', { status: sent ? 'DRAFT' : 'PUBLISHED' });
        }}
      >
        {sent ? 'Take back to draft' : sendLabel}
      </button>
    </>
  );
}

/** The PC's plan: only its buttons (its items show under each section). The add form opens under them. */
export function PcPlanTools({
  title,
  plan,
  noSection,
  week,
  sections,
  addFor,
  projects,
  topics,
  onChanged,
  onAdded,
}: {
  title: string;
  plan: PlanHead;
  /** How many of its items have no section yet. */
  noSection: number;
  week: { first: string; last: string };
  sections: { id: string; name: string }[];
  addFor: string;
  projects: ProjectRow[];
  topics: TopicRow[];
  onChanged: () => void;
  onAdded: (sectionId: string | null) => void;
}) {
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      <div className="wk-panel-head" style={{ marginBottom: 12 }}>
        <h3 style={{ margin: 0 }}>{title}</h3>
        <div className="wk-actions">
          <PlanButtons plan={plan} tag="PC’S PLAN" noSection={noSection} onChanged={onChanged} onError={setError} />
          {!showAdd && (
            <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
              + Add a work item
            </button>
          )}
        </div>
      </div>
      <ErrorLine text={error} />
      {showAdd && (
        <div className="wk-add">
          <ItemForm
            initial={emptyForm({ target: addFor })}
            mode="pc"
            sectionOptions={sections}
            projects={projects}
            topics={topics}
            week={week}
            submitLabel="+ Add item"
            cancelLabel="Close"
            onCancel={() => setShowAdd(false)}
            onSubmit={async (v, drawings) => {
              const body = toBody(v, topics);
              const { added, error: err } = await addItem(plan.id, body, drawings);
              setError(err ?? '');
              if (!added) return false;
              setShowAdd(false);
              onAdded(body.sectionId);
              onChanged();
              return true;
            }}
          />
        </div>
      )}
    </>
  );
}

/**
 * Everything a section has for the week in one table: what the PC gave it, its
 * own plan, and what other sections sent it. `section.id` null = the PC's items
 * that have no section yet. A unit's card (VCSC-2) works the same for one unit.
 */
export default function WeeklySectionCard({
  section,
  planIds,
  sections,
  canManage,
  makePlan,
  projects,
  topics,
  onChanged,
  version,
}: {
  section: { id: string | null; name: string; type?: string };
  planIds: string[];
  sections: { id: string; name: string }[];
  canManage: boolean;
  /** Buttons to make the section's own plan, when its head has none yet. */
  makePlan?: React.ReactNode;
  projects: ProjectRow[];
  topics: TopicRow[];
  onChanged: () => void;
  /** Goes up when any plan on the page changed. */
  version: number;
}) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const extras = useExtras();
  const ids = planIds.join(',');

  useEffect(() => {
    let stale = false;
    Promise.all((ids ? ids.split(',') : []).map((id) => fetch(`/api/weekly-plans/${id}`).then((r) => (r.ok ? r.json() : null)))).then(
      (d) => !stale && setPlans(d.filter(Boolean)),
      () => !stale && setError('Could not load the work items.')
    );
    return () => {
      stale = true;
    };
  }, [ids, version]);

  if (!plans) return <div className="card">{error ? <ErrorLine text={error} /> : 'Loading…'}</div>;

  const own = plans.find((p) => p.ownerNodeId && p.ownerNodeId === section.id) ?? null;
  const isUnit = section.type === 'UNIT';
  const givenHere = (i: Item) => section.id !== null && (isUnit ? i.cellId : i.sectionId) === section.id;
  const isHere = (p: Plan, i: Item) => {
    if (section.id === null) return !p.ownerNodeId && !sections.some((s) => s.id === i.sectionId);
    return p === own || givenHere(i);
  };
  const rows = plans.flatMap((plan) => plan.items.filter((i) => isHere(plan, i)).map((item) => ({ plan, item })));

  const nodes = plans[0]?.nodes ?? [];
  const units = section.id ? descendantsOf(nodes, section.id) : [];
  const allSections = flattenNodes(nodes).filter((n) => n.type === 'SECTION');
  const nameOf = (id: string | null) => nodes.find((n) => n.id === id)?.name ?? 'A section';
  /** Is this plan a unit's own? */
  const unitOwner = (p: Plan) => nodes.some((n) => n.id === p.ownerNodeId && n.type === 'UNIT');
  // In its own plan a section picks its units or another section; itself only when it has no units.
  const otherSections = (current?: string | null) => allSections.filter((n) => n.id !== section.id || units.length === 0 || current === n.id);

  const save = async (plan: Plan, id: string, patch: Record<string, unknown>) => {
    const err = await send(`/api/weekly-plans/${plan.id}/items/${id}`, 'PATCH', patch);
    setError(err ?? '');
    if (!err) onChanged();
    return !err;
  };
  const remove = async (plan: Plan, it: Item) => {
    const used = it._count.dailyItems > 0 ? ` It is already used in ${it._count.dailyItems} daily plan item(s); those stay but lose the link.` : '';
    if (!confirm(`Delete "${it.description}"?${used}`)) return;
    const err = await send(`/api/weekly-plans/${plan.id}/items/${it.id}`, 'DELETE');
    setError(err ?? '');
    if (!err) onChanged();
  };

  /** Who may do what on a row. */
  const rights = (plan: Plan, it: Item) => {
    const sent = plan.status === 'PUBLISHED';
    const heads = (id: string | null) => !!id && plan.myNodeIds.includes(id);
    const here = givenHere(it);
    const ownHere = plan === own && plan.canEdit && here;
    const addedHere = sent && heads(it.sectionId) && it.addedBySection;
    return {
      edit: plan.canEdit || addedHere,
      respond: ownHere || (sent && here && (heads(it.sectionId) || heads(it.cellId))),
      setUnit: here && !isUnit && !(it.cellId && it.cellId === plan.ownerNodeId) && units.length > 0 && (ownHere || (sent && heads(it.sectionId))),
    };
  };

  const groups: { key: string; name: string; rows: typeof rows }[] = [];
  for (const r of rows) {
    const key = siteKey(r.item);
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, name: siteName(r.item), rows: [] }));
    g.rows.push(r);
  }
  const cols = extras ? 17 : 15;
  const workers = rows.reduce((t, r) => t + (r.item.plannedWorkers || 0), 0);
  const done = rows.filter((r) => r.item.status === 'COMPLETED').length;
  const weekOf = (p: Plan) => ({ first: isoDay(p.weekStart), last: isoDay(p.weekEnd) });

  return (
    <div className="card wk-panel" style={{ borderLeftColor: colorForName(section.name) || 'var(--color-primary-green)' }}>
      <div className="wk-panel-head" style={{ marginBottom: 12 }}>
        <div>
          <strong>{section.name}</strong>
          <span className="meta">
            {' '}
            · {rows.length} work item{rows.length === 1 ? '' : 's'} · {done} completed{workers > 0 && ` · ${workers} workers planned`}
          </span>
        </div>
        <div className="wk-actions">
          {own?.canEdit ? (
            <>
              <PlanButtons plan={{ id: own.id, status: own.status, itemCount: own.items.length }} tag="OWN PLAN" sendLabel={isUnit ? 'Send plan' : undefined} onChanged={onChanged} onError={setError} />
              {!showAdd && (
                <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
                  + Add a work item
                </button>
              )}
            </>
          ) : own ? (
            <span className={`tag ${own.status === 'PUBLISHED' ? 'tag-published' : 'tag-draft'}`}>OWN PLAN {own.status === 'PUBLISHED' ? 'SENT' : 'DRAFT'}</span>
          ) : (
            makePlan
          )}
        </div>
      </div>
      <ErrorLine text={error} />
      {own?.canEdit && showAdd && (
        <div className="wk-add">
          <ItemForm
            initial={emptyForm(isUnit ? { target: `u:${section.id}` } : {})}
            mode="pc"
            sectionOptions={otherSections()}
            unitOptions={units}
            targets={isUnit ? unitTargets(nodes, own.ownerNodeId!) : undefined}
            projects={projects}
            topics={topics}
            week={weekOf(own)}
            submitLabel="+ Add item"
            cancelLabel="Close"
            onCancel={() => setShowAdd(false)}
            onSubmit={async (v, drawings) => {
              const { added, error: err } = await addItem(own.id, toBody(v, topics, own.ownerNodeId, isUnit), drawings);
              setError(err ?? '');
              if (!added) return false;
              setShowAdd(false);
              onChanged();
              return true;
            }}
          />
        </div>
      )}
      {rows.length === 0 ? (
        <p className="meta" style={{ margin: 0 }}>
          No work items for this week yet.
        </p>
      ) : (
        <div className="table-scroll">
          <table className="plan-table wk-table">
            <thead>
              <tr>
                <th>Sl.no</th>
                <th>Code</th>
                <th>Description of work</th>
                <th>From</th>
                <th title="Shown once the section sends a status back">Status</th>
                <th>Qty.</th>
                <th>Units</th>
                <th>Rate</th>
                <th title="A unit of this section, or another section. — means no unit picked yet">Given to</th>
                <th>Start date</th>
                <th>End date</th>
                <th>Days</th>
                <th>Remarks</th>
                {extras && <th title="From whoever sent the work">Drawings</th>}
                <th>Workers</th>
                {extras && <th title="Planned by whoever the work was sent to">Materials &amp; vehicles</th>}
                <th>Section remarks</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g, gi) => (
                <Fragment key={g.key}>
                  <tr className="wk-group-row">
                    <td>{gi + 1}</td>
                    <td colSpan={cols - 1}>
                      <strong>{g.name}</strong>
                    </td>
                  </tr>
                  {g.rows.map(({ plan, item: it }) => {
                    const can = rights(plan, it);
                    const planOwner = plan.ownerNodeId;
                    const itemPath = `/api/weekly-plans/${plan.id}/items/${it.id}`;
                    if (editingId === it.id && can.edit) {
                      const inOwn = plan === own && plan.canEdit;
                      const byUnit = unitOwner(plan);
                      return (
                        <tr key={it.id} className="row-editing">
                          <td colSpan={cols}>
                            <ItemForm
                              initial={formFromItem(it, inOwn ? planOwner : null, byUnit)}
                              mode={it.addedBySection && !it.projectId ? 'section' : 'pc'}
                              sectionOptions={inOwn ? otherSections(it.cellId ? null : it.sectionId) : plan.canEdit ? allSections : allSections.filter((n) => plan.myNodeIds.includes(n.id))}
                              unitOptions={inOwn ? units : []}
                              targets={byUnit ? unitTargets(nodes, planOwner!) : undefined}
                              projects={projects}
                              topics={topics}
                              week={weekOf(plan)}
                              submitLabel="Save"
                              onCancel={() => setEditingId(null)}
                              onSubmit={async (v, drawings) => {
                                const ok = await save(plan, it.id, toBody(v, topics, inOwn ? planOwner : null, byUnit));
                                if (ok && drawings.length > 0) {
                                  setError((await uploadDrawings(itemPath, drawings)) ?? '');
                                  onChanged();
                                }
                                if (ok) setEditingId(null);
                                return ok;
                              }}
                            />
                          </td>
                        </tr>
                      );
                    }
                    return (
                      <WorkRow
                        key={it.id}
                        item={it}
                        from={!planOwner ? 'PC' : planOwner === section.id ? 'Own plan' : nameOf(planOwner)}
                        givenTo={
                          !givenHere(it) && it.cell && unitOwner(plan) ? (
                            <SectionName name={it.cell.name} colorOf={it.section?.name} />
                          ) : !givenHere(it) && it.section ? (
                            <SectionName name={it.section.name} />
                          ) : it.cell ? (
                            <SectionName name={it.cell.name} colorOf={section.name} />
                          ) : (
                            <span className="meta">—</span>
                          )
                        }
                        units={units}
                        canSetUnit={can.setUnit}
                        canRespond={can.respond}
                        showRate={canManage || plan.canEdit}
                        extraCells={
                          extras
                            ? {
                                drawings: (
                                  <DrawingsCell
                                    itemPath={itemPath}
                                    drawings={it.drawings ?? []}
                                    canChange={can.edit}
                                    onDone={(err) => {
                                      setError(err ?? '');
                                      onChanged();
                                    }}
                                  />
                                ),
                                resources: <ResourcesCell itemPath={itemPath} title={`${it.code} · ${it.description}`} planned={{ materials: it.materials ?? [], vehicles: it.vehicles ?? [] }} canPlan={can.respond} onSaved={onChanged} />,
                              }
                            : null
                        }
                        onSave={(patch) => save(plan, it.id, patch)}
                        onEdit={can.edit ? () => setEditingId(it.id) : undefined}
                        onDelete={can.edit ? () => remove(plan, it) : undefined}
                      />
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
