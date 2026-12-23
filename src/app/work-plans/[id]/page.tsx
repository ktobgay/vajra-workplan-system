'use client';

import { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import { DateField, MonthField } from '@/components/DateField';
import PdfButtons from '@/components/PdfButtons';
import SiteScopeBar, { buildSiteOptions, siteKeyOf, type Scope } from '@/components/SiteScopeBar';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useAccess } from '@/lib/useAccess';
import { formatTime12h, toLocalISODate } from '@/lib/format';
import { buildOrgColorMap } from '@/lib/orgColors';
import { Combobox } from '@/components/Combobox';
import type { CurrentAttendeeStatus } from '@/lib/attendance';
import { itemsOrLegacy, type EntryItemInput } from '@/lib/entryItems';

// The plan's day ('YYYY-MM-DD'), so work item editors can offer that day's Weekly Plan items.
const PlanDateContext = createContext('');

type WeeklyPick = {
  id: string;
  code: string;
  description: string;
  quantity: number | null;
  unit: string | null;
  plannedWorkers: number | null;
  topicId: string | null;
  projectId: string | null;
  workName: string | null;
  project: { name: string } | null;
  topic: { name: string } | null;
};

/** Weekly Plan items this unit can pick on the plan's day. */
function useWeeklyPicks(orgNodeId: string): WeeklyPick[] {
  const date = useContext(PlanDateContext);
  const [picks, setPicks] = useState<WeeklyPick[]>([]);
  useEffect(() => {
    if (!orgNodeId || !date) {
      setPicks([]);
      return;
    }
    fetch(`/api/weekly-plans/pick?orgNodeId=${encodeURIComponent(orgNodeId)}&date=${date}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setPicks(Array.isArray(d) ? d : []))
      .catch(() => setPicks([]));
  }, [orgNodeId, date]);
  return picks;
}

/** A typed head-count, at least 1. The box itself may be empty while typing. */
const countOf = (v: string) => Math.max(1, parseInt(v, 10) || 1);

type Requisition = {
  id: string;
  targetOrgNode: { id: string; name: string };
  manpowerTypeId: string | null;
  driverVehicleId: string | null;
  manpowerLabel: string;
  quantity: number;
  purpose: string | null;
  fulfillments: { id: string }[];
};

type Entry = {
  id: string;
  section: string;
  topic: string | null;
  topicId: string | null;
  linkedTopic: { id: string; name: string; project: { id: string; name: string } } | null;
  discussionPoints: string[];
  manpowerLines: string[];
  actionResponsible: string | null;
  orgNode: { id: string; name: string } | null;
  createdBy: { id: string; name: string } | null;
  manpowerRequisitions: Requisition[];
  workDistributionGroup: { drivers: { driverVehicleId: string }[] } | null;
  // Agenda 2 work items, each with its own manpower (empty for entries from
  // before per-item entry — those show discussionPoints/manpowerLines as-is).
  items: { id: string; text: string; manpowerLines: string[]; weeklyItemId?: string | null }[];
};

type ProjectRow = { id: string; name: string };
type TopicRow = { id: string; name: string; projectId: string };

type Plan = {
  id: string;
  projectName: string;
  meetingDate: string;
  startTime: string | null;
  endTime: string | null;
  venue: string | null;
  status: 'DRAFT' | 'PUBLISHED';
  sods: { id: string; user: { id: string; name: string; designation: string | null } }[];
  attendees: AttendeeRow[];
  entries: Entry[];
  workDistribution: { id: string } | null;
};

type OrgNode = { id: string; name: string; type: string };
type UserRow = { id: string; name: string; designation: string | null };
type AttendeeWorkerRow = { id: string; name: string; designation: string; category: string | null };
type ManpowerTypeRow = { id: string; label: string };
type AttendeeStatus = CurrentAttendeeStatus;
type AttendeeRow = { id: string; name: string; designation: string | null; userId: string | null; workerId?: string | null; status: AttendeeStatus; remark: string | null };

const ATTENDEE_STATUS_LABELS: Record<AttendeeStatus, string> = {
  PRESENT: 'Present',
  ABSENT: 'Absent',
  LEAVE: 'Leave',
  ON_TOUR: 'On Tour',
};

function BulletEditor({ values, onChange }: { values: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('');
  return (
    <div>
      {values.map((v, i) => (
        <div className="bullet-input-row" key={i}>
          <input
            value={v}
            onChange={(e) => {
              const next = [...values];
              next[i] = e.target.value;
              onChange(next);
            }}
          />
          <button type="button" className="icon-btn" onClick={() => onChange(values.filter((_, idx) => idx !== i))}>
            ×
          </button>
        </div>
      ))}
      <div className="bullet-input-row">
        <input
          value={draft}
          placeholder="Add a line, press Enter"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && draft.trim()) {
              e.preventDefault();
              onChange([...values, draft.trim()]);
              setDraft('');
            }
          }}
          onBlur={() => {
            // Commit whatever was typed even if the user clicked "Save"/"Add"
            // straight away instead of pressing Enter first — otherwise that
            // line silently never gets saved.
            if (draft.trim()) {
              onChange([...values, draft.trim()]);
              setDraft('');
            }
          }}
        />
      </div>
    </div>
  );
}

const DRIVER_OPTION_PREFIX = 'driver::';

type ManpowerOptions = { manpowerTypes: ManpowerTypeRow[]; driverNames: string[] };

const lineLabel = (line: string) => line.replace(/\s*\(\d+\)\s*$/, '').trim();

// A unit's manpower types, plus — for Mechanical, which owns the Driver &
// Vehicle list — its drivers' names. Loaded once per entry and shared by every
// work item's picker.
function useManpowerOptions(orgNodeId: string): ManpowerOptions {
  const [options, setOptions] = useState<ManpowerOptions>({ manpowerTypes: [], driverNames: [] });
  useEffect(() => {
    if (!orgNodeId) return;
    Promise.all([
      fetch(`/api/manpower-types?orgNodeId=${orgNodeId}&activeOnly=1`).then((r) => r.json()),
      fetch(`/api/drivers?activeOnly=1&unit=${orgNodeId}`).then((r) => r.json()),
    ]).then(([types, drivers]) =>
      setOptions({
        manpowerTypes: Array.isArray(types) ? types : [],
        driverNames: Array.from(new Set((Array.isArray(drivers) ? drivers : []).map((x: { driverName: string }) => x.driverName.trim()))),
      })
    );
  }, [orgNodeId]);
  return options;
}

// A driver named here is labour, same as any other worker: the line is just
// "<name> (1)". Their driving/operating role is set separately, as the group's
// Driver & Vehicle in Work Distribution. `takenLabels` — every line already
// on the entry — keeps one driver from being named twice across work items.
function ManpowerPicker({
  options,
  values,
  takenLabels,
  onChange,
}: {
  options: ManpowerOptions;
  values: string[];
  takenLabels: string[];
  onChange: (v: string[]) => void;
}) {
  const { manpowerTypes, driverNames } = options;
  const [manpowerTypeId, setManpowerTypeId] = useState('');
  const [manpowerCount, setManpowerCount] = useState('1');

  useEffect(() => {
    setManpowerTypeId(manpowerTypes[0]?.id || '');
  }, [manpowerTypes]);

  const taken = new Set(takenLabels.map((l) => lineLabel(l).toLowerCase()));
  const drivers = driverNames
    .filter((name) => !taken.has(name.toLowerCase()))
    .map((name) => ({ id: `${DRIVER_OPTION_PREFIX}${name}`, label: name }));
  const sections =
    drivers.length > 0
      ? [
          { label: 'Manpower types', options: manpowerTypes },
          { label: 'Drivers', options: drivers },
        ].filter((s) => s.options.length > 0)
      : [{ label: '', options: manpowerTypes }];
  const pickingDriver = manpowerTypeId.startsWith(DRIVER_OPTION_PREFIX);

  return (
    <div>
      {values.map((m, i) => (
        <div className="bullet-input-row" key={i}>
          <input
            value={m}
            onChange={(e) => {
              const next = [...values];
              next[i] = e.target.value;
              onChange(next);
            }}
          />
          <button type="button" className="icon-btn" onClick={() => onChange(values.filter((_, idx) => idx !== i))}>
            ×
          </button>
        </div>
      ))}
      <div className="bullet-input-row">
        {manpowerTypes.length > 0 || drivers.length > 0 ? (
          <Combobox
            sections={sections}
            value={manpowerTypeId}
            onSelect={setManpowerTypeId}
            getLabel={(m) => m.label}
            getSearchText={(m) => m.label}
            placeholder={drivers.length > 0 ? 'Search a manpower type or driver…' : 'Search or select a manpower type…'}
            emptyText="No manpower type matches that search."
          />
        ) : (
          <span className="meta" style={{ padding: '9px 0' }}>
            No manpower types set up for this unit yet — add some under Master Data.
          </span>
        )}
        {!pickingDriver && (
          <input
            type="number"
            min={1}
            value={manpowerCount}
            onChange={(e) => setManpowerCount(e.target.value)}
            onBlur={() => setManpowerCount(String(countOf(manpowerCount)))}
            style={{ width: 70 }}
          />
        )}
        <button
          type="button"
          className="btn btn-secondary"
          disabled={!manpowerTypeId}
          onClick={() => {
            if (pickingDriver) {
              const driver = drivers.find((d) => d.id === manpowerTypeId);
              if (!driver) return;
              onChange([...values, `${driver.label} (1)`]);
              setManpowerTypeId(manpowerTypes[0]?.id || '');
              return;
            }
            const type = manpowerTypes.find((m) => m.id === manpowerTypeId);
            if (!type) return;
            onChange([...values, `${type.label} (${countOf(manpowerCount)})`]);
            setManpowerCount('1');
          }}
        >
          + Add manpower
        </button>
      </div>
    </div>
  );
}

// Agenda 2's Discussion (work items), each with its own Action /
// Responsibility — Manpower Required.
function WorkItemsEditor({
  orgNodeId,
  topicId,
  items,
  onChange,
  onPickSite,
}: {
  orgNodeId: string;
  topicId?: string;
  items: EntryItemInput[];
  onChange: (items: EntryItemInput[]) => void;
  /** Called with the weekly item's project / topic, so the entry's Project & Topic fill in. */
  onPickSite?: (projectId: string | null, topicId: string | null) => void;
}) {
  const options = useManpowerOptions(orgNodeId);
  const weeklyPicks = useWeeklyPicks(orgNodeId);
  const pickedIds = new Set(items.map((it) => it.weeklyItemId).filter(Boolean));
  // Items of the chosen site first; items with no site always fit.
  const freePicks = weeklyPicks.filter((p) => !pickedIds.has(p.id) && (!topicId || !p.topicId || p.topicId === topicId));
  const pickCode = (id: string | null | undefined) => (id ? weeklyPicks.find((p) => p.id === id)?.code ?? 'Weekly' : null);
  const [draft, setDraft] = useState('');
  const allLines = items.flatMap((it) => it.manpowerLines);
  const update = (i: number, patch: Partial<EntryItemInput>) => onChange(items.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
  const addDraft = () => {
    if (!draft.trim()) return;
    onChange([...items, { text: draft.trim(), manpowerLines: [] }]);
    setDraft('');
  };

  return (
    <div>
      {items.map((it, i) => (
        <div key={i} className="node-block" style={{ background: 'var(--bg-page)', marginBottom: 8 }}>
          <div className="bullet-input-row">
            <strong style={{ minWidth: 22 }}>{i + 1}.</strong>
            {it.weeklyItemId && (
              <span className="weekly-link-tag" title="Picked from the Weekly Plan">
                {pickCode(it.weeklyItemId)}
              </span>
            )}
            <input value={it.text} placeholder="Work item" onChange={(e) => update(i, { text: e.target.value })} />
            <button type="button" className="icon-btn" title="Remove this work item" onClick={() => onChange(items.filter((_, idx) => idx !== i))}>
              ×
            </button>
          </div>
          <div className="meta" style={{ margin: '6px 0 4px' }}>
            Manpower Required
          </div>
          <ManpowerPicker options={options} values={it.manpowerLines} takenLabels={allLines} onChange={(v) => update(i, { manpowerLines: v })} />
        </div>
      ))}
      {freePicks.length > 0 && (
        <div className="bullet-input-row weekly-pick-row">
          <select
            value=""
            onChange={(e) => {
              const p = weeklyPicks.find((x) => x.id === e.target.value);
              if (!p) return;
              onChange([...items, { text: p.description, manpowerLines: [], weeklyItemId: p.id }]);
              if (!topicId && (p.projectId || p.topicId)) onPickSite?.(p.projectId ?? null, p.topicId ?? null);
            }}
          >
            <option value="">+ Pick from Weekly Plan ({freePicks.length})…</option>
            {freePicks.map((p) => (
              <option key={p.id} value={p.id}>
                {[p.topic?.name || p.project?.name || p.workName, p.code, p.description].filter(Boolean).join(' · ')}
                {p.quantity != null ? ` — ${p.quantity} ${p.unit ?? ''}`.trimEnd() : ''}
                {p.plannedWorkers != null ? ` — ${p.plannedWorkers} workers planned` : ''}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="bullet-input-row">
        <input
          value={draft}
          placeholder="Add a work item, press Enter"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addDraft();
            }
          }}
        />
        <button type="button" className="btn btn-secondary" disabled={!draft.trim()} onClick={addDraft}>
          + Add work item
        </button>
      </div>
    </div>
  );
}

function flattenOrgTree(nodes: any[], depth = 0): { id: string; name: string; depth: number }[] {
  return nodes.flatMap((n: any) => [
    { id: n.id, name: n.name, depth },
    ...flattenOrgTree(n.children || [], depth + 1),
  ]);
}

// A driver & vehicle requisition (raised from Work Distribution's Driver &
// Vehicle field) is met once Mechanical has set it as the entry's group's
// Driver & Vehicle.
function isDriverRequisitionAssigned(r: Requisition, groupDriverVehicleIds: string[]): boolean {
  return !!r.driverVehicleId && groupDriverVehicleIds.includes(r.driverVehicleId);
}

function requisitionStatus(r: Requisition, groupDriverVehicleIds: string[]): string {
  if (r.driverVehicleId) return isDriverRequisitionAssigned(r, groupDriverVehicleIds) ? 'Assigned' : 'Pending';
  const fulfilled = r.fulfillments.length;
  if (fulfilled === 0) return 'Pending';
  if (fulfilled < r.quantity) return `Partially fulfilled (${fulfilled}/${r.quantity})`;
  return `Fulfilled (${fulfilled}/${r.quantity})`;
}

// Lets a unit head, right from their own Agenda 2 entry, ask another unit
// for workers of a given type/quantity — e.g. Civil requisitions 3 Welders
// from Electrical. The requisition then shows up on Electrical's
// /manpower-requisitions page for their head to fulfill by dispatching
// named workers, which lands directly on Civil's Work Distribution roster
// for that day. Each add/cancel here is an immediate API call (not staged
// behind the entry's own Save button) since it needs to be visible to the
// other unit's head right away.
// One selectable option per (manpower type, unit it's scoped to) pair —
// lets a head pick "Welder — Electrical" directly, in one searchable step,
// instead of picking the unit first and only then seeing that unit's types.
// A type scoped to more than one unit produces one option per unit; a fully
// unscoped/company-wide type is excluded entirely — there's no single real
// unit's roster it could resolve to, so it can't be a target for a
// cross-unit requisition. The requesting unit's own node is always excluded
// (can't requisition from yourself).
type TypeUnitOption = { id: string; manpowerTypeId: string; orgNodeId: string; label: string; unitName: string };

function useManpowerTypeUnitOptions(excludeOrgNodeId: string): { label: string; options: TypeUnitOption[] }[] {
  const [allTypes, setAllTypes] = useState<{ id: string; label: string; orgNodes: { id: string; name: string }[] }[]>([]);

  useEffect(() => {
    fetch('/api/manpower-types?activeOnly=1')
      .then((r) => r.json())
      .then((d) => setAllTypes(Array.isArray(d) ? d : []));
  }, []);

  const options: TypeUnitOption[] = allTypes.flatMap((t) =>
    t.orgNodes
      .filter((n) => n.id !== excludeOrgNodeId)
      .map((n) => ({ id: `${t.id}::${n.id}`, manpowerTypeId: t.id, orgNodeId: n.id, label: t.label, unitName: n.name }))
  );
  const unitNames = Array.from(new Set(options.map((o) => o.unitName))).sort((a, b) => a.localeCompare(b));
  return unitNames.map((name) => ({ label: name, options: options.filter((o) => o.unitName === name) }));
}

function RequisitionPanel({
  entryId,
  requisitions,
  excludeOrgNodeId,
  groupDriverVehicleIds,
  onChanged,
}: {
  entryId: string;
  requisitions: Requisition[];
  excludeOrgNodeId: string;
  groupDriverVehicleIds: string[];
  onChanged: () => void;
}) {
  const sections = useManpowerTypeUnitOptions(excludeOrgNodeId);
  const [selectedId, setSelectedId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [purpose, setPurpose] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const selected = sections.flatMap((s) => s.options).find((o) => o.id === selectedId);
  // Inline edit of one requisition.
  const [editId, setEditId] = useState<string | null>(null);
  const [editSel, setEditSel] = useState('');
  const [editQty, setEditQty] = useState('1');
  const [editPurpose, setEditPurpose] = useState('');

  function startEdit(r: Requisition) {
    setEditId(r.id);
    setEditSel(r.manpowerTypeId ? `${r.manpowerTypeId}::${r.targetOrgNode.id}` : '');
    setEditQty(String(r.quantity));
    setEditPurpose(r.purpose || '');
    setError('');
  }

  async function saveEdit(r: Requisition) {
    const opt = sections.flatMap((s) => s.options).find((o) => o.id === editSel);
    setBusy(true);
    setError('');
    const res = await fetch(`/api/manpower-requisitions/${r.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        purpose: editPurpose.trim(),
        ...(r.driverVehicleId ? {} : { quantity: countOf(editQty) }),
        ...(opt && !r.driverVehicleId && r.fulfillments.length === 0 ? { manpowerTypeId: opt.manpowerTypeId, targetOrgNodeId: opt.orgNodeId } : {}),
      }),
    });
    setBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Could not save the requisition.');
      return;
    }
    setEditId(null);
    onChanged();
  }

  async function addRequisition() {
    if (!selected || !purpose.trim()) return;
    setBusy(true);
    setError('');
    const res = await fetch('/api/manpower-requisitions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sectionEntryId: entryId,
        targetOrgNodeId: selected.orgNodeId,
        manpowerTypeId: selected.manpowerTypeId,
        quantity: countOf(quantity),
        purpose: purpose.trim(),
      }),
    });
    setBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to add requisition.');
      return;
    }
    setSelectedId('');
    setQuantity('1');
    setPurpose('');
    onChanged();
  }

  async function cancelRequisition(id: string) {
    setBusy(true);
    setError('');
    const res = await fetch(`/api/manpower-requisitions/${id}`, { method: 'DELETE' });
    setBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to cancel requisition.');
      return;
    }
    onChanged();
  }

  return (
    <div className="field">
      <label>Requisition manpower from another unit</label>
      {requisitions.length > 0 && (
        <ul style={{ margin: '2px 0 8px' }}>
          {requisitions.map((r) =>
            editId === r.id ? (
              <li key={r.id} style={{ marginBottom: 6 }}>
                <div className="bullet-input-row" style={{ flexWrap: 'wrap' }}>
                  {!r.driverVehicleId && r.fulfillments.length === 0 ? (
                    <Combobox
                      sections={sections}
                      value={editSel}
                      onSelect={setEditSel}
                      getLabel={(o) => `${o.label} — ${o.unitName}`}
                      getSearchText={(o) => `${o.label} ${o.unitName}`}
                      placeholder="Search a manpower type…"
                      emptyText="No manpower type matches that search."
                    />
                  ) : (
                    <span>
                      {r.manpowerLabel} from <strong>{r.targetOrgNode.name}</strong>
                    </span>
                  )}
                  {!r.driverVehicleId && (
                    <input
                      type="number"
                      min={Math.max(1, r.fulfillments.length)}
                      value={editQty}
                      onChange={(e) => setEditQty(e.target.value)}
                      onBlur={() => setEditQty(String(countOf(editQty)))}
                      style={{ width: 70 }}
                      aria-label="Quantity"
                    />
                  )}
                  <input
                    placeholder="What is this for?"
                    value={editPurpose}
                    onChange={(e) => setEditPurpose(e.target.value)}
                    style={{ flex: 1, minWidth: 180 }}
                  />
                  <button type="button" className="btn btn-primary" disabled={busy || !editPurpose.trim()} onClick={() => saveEdit(r)}>
                    Save
                  </button>
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setEditId(null)}>
                    Cancel
                  </button>
                </div>
              </li>
            ) : (
            <li key={r.id} style={{ marginBottom: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>
                  {r.manpowerLabel} ({r.quantity}) from <strong>{r.targetOrgNode.name}</strong> —{' '}
                  <em>{requisitionStatus(r, groupDriverVehicleIds)}</em>
                </span>
                <button type="button" className="icon-btn" title="Edit requisition" disabled={busy} onClick={() => startEdit(r)}>
                  ✎
                </button>
                {r.fulfillments.length === 0 && !isDriverRequisitionAssigned(r, groupDriverVehicleIds) && (
                  <button type="button" className="icon-btn" title="Cancel" disabled={busy} onClick={() => cancelRequisition(r.id)}>
                    ×
                  </button>
                )}
              </div>
              {r.purpose && (
                <div className="meta" style={{ fontStyle: 'italic' }}>
                  For: {r.purpose}
                </div>
              )}
            </li>
            )
          )}
        </ul>
      )}
      {error && <div style={{ color: '#b03434', fontSize: 12.5, marginBottom: 6 }}>{error}</div>}
      <div className="bullet-input-row" style={{ flexWrap: 'wrap' }}>
        <Combobox
          sections={sections}
          value={selectedId}
          onSelect={setSelectedId}
          getLabel={(o) => o.label}
          getSearchText={(o) => `${o.label} ${o.unitName}`}
          placeholder="Search a manpower type…"
          emptyText="No manpower type matches that search."
        />
        <input
          type="number"
          min={1}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          onBlur={() => setQuantity(String(countOf(quantity)))}
          style={{ width: 70 }}
        />
        <input
          placeholder="What is this for?"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          style={{ flex: 1, minWidth: 180 }}
        />
        <button type="button" className="btn btn-secondary" disabled={!selectedId || !purpose.trim() || busy} onClick={addRequisition}>
          + Requisition manpower
        </button>
      </div>
      {selected && (
        <div className="meta" style={{ marginTop: 4 }}>
          From {selected.unitName}
        </div>
      )}
    </div>
  );
}

// Agenda 2's Topic/Section is picked from a shared list (Project, then that
// Project's Topics) instead of typed free — several units can each add their
// own entry under the exact same Topic. The list is managed elsewhere (only
// Admin or the 3 named division heads can add to it — see Master Data →
// Projects & Topics); this component only reads it.
function ProjectTopicPicker({
  projectId,
  topicId,
  onChangeProject,
  onChangeTopic,
}: {
  projectId: string;
  topicId: string;
  onChangeProject: (id: string) => void;
  onChangeTopic: (id: string) => void;
}) {
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [topics, setTopics] = useState<TopicRow[]>([]);

  useEffect(() => {
    fetch('/api/projects?activeOnly=1')
      .then((r) => r.json())
      .then((d) => setProjects(Array.isArray(d) ? d : []));
  }, []);

  useEffect(() => {
    if (!projectId) {
      setTopics([]);
      return;
    }
    fetch(`/api/topics?projectId=${projectId}&activeOnly=1`)
      .then((r) => r.json())
      .then((d) => setTopics(Array.isArray(d) ? d : []));
  }, [projectId]);

  return (
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
      <select
        value={projectId}
        onChange={(e) => {
          onChangeProject(e.target.value);
          onChangeTopic('');
        }}
      >
        <option value="">— Select Project —</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <select value={topicId} onChange={(e) => onChangeTopic(e.target.value)} disabled={!projectId}>
        <option value="">— Select Topic / Section —</option>
        {topics.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      {projectId && topics.length === 0 && (
        <span className="meta" style={{ padding: '9px 0' }}>
          No Topics/Sections set up for this Project yet.
        </span>
      )}
    </div>
  );
}

export default function WorkPlanDetailPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const { data: session } = useSession();
  const { has } = useAccess();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [myNodes, setMyNodes] = useState<OrgNode[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  // Assistants and OJTs who can be added as attendees.
  const [attendeeWorkers, setAttendeeWorkers] = useState<AttendeeWorkerRow[]>([]);
  const [orgTree, setOrgTree] = useState<any[]>([]);
  const [error, setError] = useState('');
  const colorMap = useMemo(() => buildOrgColorMap(orgTree), [orgTree]);
  const flatNodes = useMemo(() => flattenOrgTree(orgTree), [orgTree]);
  const [duplicating, setDuplicating] = useState(false);
  const [showDuplicateDate, setShowDuplicateDate] = useState(false);
  const [duplicateDate, setDuplicateDate] = useState('');
  // Which agenda entries (and their Work Distribution groups) to carry over.
  const [dupSelected, setDupSelected] = useState<Set<string>>(new Set());
  // Which work items and manpower requisitions (Agenda 2) to carry over (ids
  // of both); an entry that has any goes along when at least one is ticked.
  const [dupItems, setDupItems] = useState<Set<string>>(new Set());
  const [attendeeSearch, setAttendeeSearch] = useState('');
  const [canOpenPlan, setCanOpenPlan] = useState(false);
  const [ownNodes, setOwnNodes] = useState<OrgNode[]>([]);
  const [scope, setScope] = useState<Scope>('mine');
  const [site, setSite] = useState('all');

  const userId = (session?.user as any)?.id;
  const role = (session?.user as any)?.role;
  const isAdminOrDirector = has('workPlanManage', role === 'ADMIN' || role === 'DIRECTOR');
  const isSod = !!plan?.sods.some((s) => s.user.id === userId);
  const locked = plan?.status === 'PUBLISHED';
  // Meeting Info & Attendees are Admin/Director-only to even see, no SOD
  // exception — a regular head/staff (including the assigned SOD) only sees
  // Agenda 1/3/4 and their own unit's Agenda 2 rows.
  const canEditMeetingInfo = !locked && isAdminOrDirector;

  const load = useCallback(async () => {
    const res = await fetch(`/api/work-plans/${params.id}`);
    if (res.ok) setPlan(await res.json());
  }, [params.id]);

  useEffect(() => {
    load();
    fetch('/api/org/my-nodes').then((r) => r.json()).then((d) => setMyNodes(Array.isArray(d) ? d : []));
    fetch('/api/org/my-nodes?own=1').then((r) => r.json()).then((d) => setOwnNodes(Array.isArray(d) ? d : []));
    fetch('/api/users?management=1').then((r) => r.json()).then((d) => setUsers(Array.isArray(d) ? d : []));
    fetch('/api/workers?activeOnly=1')
      .then((r) => r.json())
      .then((d) => setAttendeeWorkers(Array.isArray(d) ? d.filter((w: AttendeeWorkerRow) => w.category === 'ASSISTANT' || w.category === 'OJT') : []));
    fetch('/api/org').then((r) => r.json()).then((d) => setOrgTree(Array.isArray(d) ? d : []));
    fetch('/api/org/can-open-work-plan').then((r) => r.json()).then((d) => setCanOpenPlan(!!d?.allowed));
  }, [load]);

  async function api(url: string, method: string, body?: any) {
    setError('');
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Something went wrong.');
      return null;
    }
    await load();
    return res.json();
  }

  function openDuplicatePicker() {
    // Default to the day right after this plan's meeting date — most of the
    // time the same plan just carries over to the next day.
    const base = plan ? new Date(plan.meetingDate) : new Date();
    base.setDate(base.getDate() + 1);
    setDuplicateDate(toLocalISODate(base));
    setDupSelected(new Set(plan ? plan.entries.map((e) => e.id) : []));
    setDupItems(new Set(plan ? plan.entries.flatMap(dupPartIds) : []));
    setShowDuplicateDate(true);
  }

  // An entry's tickable parts: its work items, then its manpower requisitions.
  function dupPartIds(e: Entry) {
    return [...e.items.map((it) => it.id), ...e.manpowerRequisitions.map((r) => r.id)];
  }

  function isDupEntrySelected(e: Entry) {
    const parts = dupPartIds(e);
    return parts.length > 0 ? parts.some((id) => dupItems.has(id)) : dupSelected.has(e.id);
  }

  function setDupEntry(e: Entry, on: boolean) {
    const next = new Set(dupSelected);
    if (on) next.add(e.id);
    else next.delete(e.id);
    setDupSelected(next);
    const parts = dupPartIds(e);
    if (parts.length > 0) {
      const items = new Set(dupItems);
      for (const id of parts) {
        if (on) items.add(id);
        else items.delete(id);
      }
      setDupItems(items);
    }
  }

  async function confirmDuplicate() {
    if (!duplicateDate) return;
    setDuplicating(true);
    setError('');
    const sodDate = toLocalISODate(new Date());
    const entryIds = plan ? plan.entries.filter(isDupEntrySelected).map((e) => e.id) : [];
    const res = await fetch(`/api/work-plans/${params.id}/duplicate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        meetingDate: duplicateDate,
        sodDate,
        entryIds,
        itemIds: plan ? plan.entries.flatMap((e) => e.items.map((it) => it.id)).filter((id) => dupItems.has(id)) : [],
        requisitionIds: plan ? plan.entries.flatMap((e) => e.manpowerRequisitions.map((r) => r.id)).filter((id) => dupItems.has(id)) : [],
      }),
    });
    setDuplicating(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to duplicate.');
      return;
    }
    const newPlan = await res.json();
    router.push(`/work-plans/${newPlan.id}`);
  }

  if (!plan) return <p>Loading…</p>;

  const driversEntries = plan.entries.filter((e) => e.section === 'DRIVERS_OPERATORS');
  const allDistributionEntries = plan.entries.filter((e) => e.section === 'WORK_DISTRIBUTION');
  // Admin/Director who also head a section start on their own section's
  // Agenda 2 rows; "Everyone" shows all of them.
  const showScope = isAdminOrDirector && ownNodes.length > 0;
  const ownNodeIds = new Set(ownNodes.map((n) => n.id));
  const scopedEntries =
    showScope && scope === 'mine' ? allDistributionEntries.filter((e) => e.orgNode && ownNodeIds.has(e.orgNode.id)) : allDistributionEntries;
  const entrySiteKey = (e: Entry) => siteKeyOf(e.topicId, e.topic);
  const siteOptions = buildSiteOptions(scopedEntries, entrySiteKey, (e) => e.topic || '');
  const activeSite = siteOptions.some((o) => o.key === site) ? site : 'all';
  const distributionEntries = activeSite === 'all' ? scopedEntries : scopedEntries.filter((e) => entrySiteKey(e) === activeSite);
  const otherEntries = plan.entries.filter((e) => e.section === 'OTHER_DISCUSSION');
  const announcementEntries = plan.entries.filter((e) => e.section === 'ANNOUNCEMENT');

  const sodUserIds = new Set(plan.sods.map((s) => s.user.id));

  // Present stays up top; anyone Absent/Leave/On Tour sinks to the
  // bottom (and gets a highlighted row, see AttendeeRowView) so they're easy
  // to spot at a glance instead of hunting through the full roster. A stable
  // sort keeps each group in its original order.
  const filteredAttendees = plan.attendees
    .filter((a) => {
      const q = attendeeSearch.trim().toLowerCase();
      if (!q) return true;
      return a.name.toLowerCase().includes(q) || (a.designation || '').toLowerCase().includes(q);
    })
    .sort((a, b) => (a.status === 'PRESENT' ? 0 : 1) - (b.status === 'PRESENT' ? 0 : 1));

  const entryActions = (e: Entry) => ({
    onDelete: () => api(`/api/work-plans/${plan.id}/entries/${e.id}`, 'DELETE'),
    onEdit: (data: any) => api(`/api/work-plans/${plan.id}/entries/${e.id}`, 'PATCH', data),
  });

  return (
    <PlanDateContext.Provider value={toLocalISODate(new Date(plan.meetingDate))}>
    <div>
      <div className="top-actions">
        <div>
          <h1>
            {plan.projectName} —{' '}
            {new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(
              new Date(plan.meetingDate)
            )}
          </h1>
          <span className={`tag ${plan.status === 'PUBLISHED' ? 'tag-published' : 'tag-draft'}`}>{plan.status}</span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {plan.workDistribution && (
            <a className="btn btn-secondary" href={`/work-distributions/${plan.workDistribution.id}`}>
              Work Distribution for this day →
            </a>
          )}
          <PdfButtons href={`/api/work-plans/${plan.id}/pdf`} label="Export PDF" title="Work Plan PDF" />
          {canOpenPlan && !showDuplicateDate && (
            <button className="btn btn-secondary" onClick={openDuplicatePicker} disabled={duplicating}>
              Duplicate to another date
            </button>
          )}
          {(isAdminOrDirector || isSod) && (
            <button
              className="btn btn-gold"
              onClick={() => api(`/api/work-plans/${plan.id}/publish`, 'POST', { status: locked ? 'DRAFT' : 'PUBLISHED' })}
            >
              {locked ? 'Reopen for editing' : 'Publish & Lock'}
            </button>
          )}
          {isAdminOrDirector && (
            <button
              className="btn btn-danger"
              onClick={async () => {
                if (!confirm('Delete this Work Plan permanently? This cannot be undone.')) return;
                const res = await fetch(`/api/work-plans/${plan.id}`, { method: 'DELETE' });
                if (res.ok) router.push('/work-plans');
                else setError('Failed to delete this work plan.');
              }}
            >
              Delete
            </button>
          )}
        </div>
      </div>

      {canOpenPlan && showDuplicateDate && (
        <div className="card dup-panel">
          <h3>Duplicate to another date</h3>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>New date</label>
              <DateField value={duplicateDate} onChange={setDuplicateDate} />
            </div>
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => {
                setDupSelected(new Set(plan.entries.map((e) => e.id)));
                setDupItems(new Set(plan.entries.flatMap(dupPartIds)));
              }}
            >
              Select all
            </button>
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => {
                setDupSelected(new Set());
                setDupItems(new Set());
              }}
            >
              Select none
            </button>
          </div>
          {(
            [
              ['DRIVERS_OPERATORS', 'Agenda 1 · Drivers & Operators'],
              ['WORK_DISTRIBUTION', 'Agenda 2 · Daily Work Distribution'],
              ['OTHER_DISCUSSION', 'Agenda 3 · Other Discussions'],
              ['ANNOUNCEMENT', 'Agenda 4 · Announcement'],
            ] as const
          ).map(([section, heading]) => {
            const list = plan.entries.filter((e) => e.section === section);
            if (list.length === 0) return null;
            return (
              <div key={section} className="dup-group">
                <div className="dup-group-head">{heading}</div>
                {list.map((e) => {
                  const title = e.linkedTopic?.name || e.topic || e.items[0]?.text || e.discussionPoints[0] || 'Untitled entry';
                  const parts = dupPartIds(e);
                  const picked = parts.filter((id) => dupItems.has(id)).length;
                  const toggle = (id: string, on: boolean) => {
                    const next = new Set(dupItems);
                    if (on) next.add(id);
                    else next.delete(id);
                    setDupItems(next);
                  };
                  return (
                    <div key={e.id}>
                      <label className="dup-item">
                        <input
                          type="checkbox"
                          checked={isDupEntrySelected(e)}
                          ref={(el) => {
                            if (el) el.indeterminate = picked > 0 && picked < parts.length;
                          }}
                          onChange={(ev) => setDupEntry(e, ev.target.checked)}
                        />
                        <span>
                          <strong>{title}</strong>
                          {e.orgNode && <span className="meta"> — {e.orgNode.name}</span>}
                          {parts.length > 1 && (
                            <span className="meta">
                              {' '}
                              · {picked} of {parts.length} selected
                            </span>
                          )}
                        </span>
                      </label>
                      {e.items.map((it) => (
                        <label key={it.id} className="dup-item dup-subitem">
                          <input type="checkbox" checked={dupItems.has(it.id)} onChange={(ev) => toggle(it.id, ev.target.checked)} />
                          <span>
                            {it.text}
                            {it.manpowerLines.length > 0 && <span className="meta"> — {it.manpowerLines.join(', ')}</span>}
                          </span>
                        </label>
                      ))}
                      {e.manpowerRequisitions.map((r) => (
                        <label key={r.id} className="dup-item dup-subitem">
                          <input type="checkbox" checked={dupItems.has(r.id)} onChange={(ev) => toggle(r.id, ev.target.checked)} />
                          <span>
                            <span className="dup-req-tag">Requisition</span>
                            {r.purpose?.trim() || (r.driverVehicleId ? 'Driver & Vehicle' : r.manpowerLabel)}
                            <span className="meta">
                              {' '}
                              — {r.manpowerLabel} ({r.quantity}) from {r.targetOrgNode.name}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  );
                })}
              </div>
            );
          })}
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button className="btn btn-primary" onClick={confirmDuplicate} disabled={duplicating || !duplicateDate}>
              {duplicating ? 'Duplicating…' : `Duplicate ${plan.entries.filter(isDupEntrySelected).length} of ${plan.entries.length} entries`}
            </button>
            <button className="btn btn-secondary" onClick={() => setShowDuplicateDate(false)} disabled={duplicating}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="card" style={{ borderColor: '#b03434', color: '#b03434' }}>
          {error}
        </div>
      )}

      {/* Meeting information — Admin/Director only */}
      {isAdminOrDirector && (
      <div className="card">
        <h3>Meeting Information</h3>
        {canEditMeetingInfo ? (
          <div style={{ display: 'flex', gap: 16, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Start Time</label>
              <input
                type="time"
                value={plan.startTime || ''}
                onChange={(e) => api(`/api/work-plans/${plan.id}`, 'PATCH', { startTime: e.target.value })}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>End Time</label>
              <input
                type="time"
                value={plan.endTime || ''}
                onChange={(e) => api(`/api/work-plans/${plan.id}`, 'PATCH', { endTime: e.target.value })}
              />
            </div>
            <div className="field" style={{ marginBottom: 0, flex: '1 1 220px' }}>
              <label>Venue</label>
              <input
                type="text"
                placeholder="e.g. Site office"
                defaultValue={plan.venue || ''}
                key={`venue-${plan.venue ?? ''}`}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v !== (plan.venue || '')) api(`/api/work-plans/${plan.id}`, 'PATCH', { venue: v || null });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
              />
            </div>
          </div>
        ) : (
          <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            Venue: {plan.venue || '—'} · Start: {formatTime12h(plan.startTime) || '—'} · End: {formatTime12h(plan.endTime) || '—'}
          </p>
        )}

        <div style={{ marginTop: 10 }}>
          <div className="meta" style={{ marginBottom: 4 }}>
            Minutes prepared by (SOD)
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {plan.sods.length === 0 && <span className="meta">— none assigned —</span>}
            {plan.sods.map((s) => (
              <span key={s.id} className="tag tag-draft" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {s.user.name}
                {!locked && isAdminOrDirector && (
                  <button
                    type="button"
                    onClick={() => api(`/api/work-plans/${plan.id}/sods/${s.user.id}`, 'DELETE')}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: 0, fontWeight: 700 }}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
          {!locked && isAdminOrDirector && (
            <select
              value=""
              onChange={(e) => e.target.value && api(`/api/work-plans/${plan.id}/sods`, 'POST', { userId: e.target.value })}
              style={{ marginTop: 6 }}
            >
              <option value="">+ Add an SOD…</option>
              {users
                .filter((u) => !sodUserIds.has(u.id))
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          )}
        </div>
      </div>
      )}

      {/* Attendees — auto-populated from every active User; this doubles as
          the day's attendance register (see Admin's Attendance report).
          Admin/Director only. */}
      {isAdminOrDirector && (
      <div className="card">
        <h3>Attendees</h3>
        <div className="field" style={{ maxWidth: 280 }}>
          <input
            placeholder="Search by name or designation…"
            value={attendeeSearch}
            onChange={(e) => setAttendeeSearch(e.target.value)}
          />
        </div>
        <table className="plan-table" style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th style={{ width: 56 }}>Sl. No.</th>
              <th>Name</th>
              <th style={{ width: 170 }}>Status</th>
              <th>Remark</th>
              {!locked && <th style={{ width: 32 }}></th>}
            </tr>
          </thead>
          <tbody>
            {filteredAttendees.map((a, i) => (
              <AttendeeRowView
                key={a.id}
                slNo={i + 1}
                a={a}
                editable={!locked}
                onUpdate={(data) => api(`/api/work-plans/${plan.id}/attendees/${a.id}`, 'PATCH', data)}
                onDelete={() => api(`/api/work-plans/${plan.id}/attendees/${a.id}`, 'DELETE')}
              />
            ))}
            {filteredAttendees.length === 0 && (
              <tr>
                <td colSpan={5} style={{ color: 'var(--text-muted)' }}>
                  {plan.attendees.length === 0 ? 'None yet.' : 'No attendees match that search.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {!locked && (
          <AttendeeForm
            users={users.filter((u) => !plan.attendees.some((a) => a.userId === u.id))}
            workers={attendeeWorkers.filter((w) => !plan.attendees.some((a) => a.workerId === w.id))}
            onAdd={(v) => api(`/api/work-plans/${plan.id}/attendees`, 'POST', v)}
          />
        )}
      </div>
      )}

      {/* Agenda 1 */}
      <div className="section-heading">Agenda 1: Drivers and Operators Distribution</div>
      <div className="card">
        <EntryList entries={driversEntries} showManpower={false} locked={locked} canManage={isAdminOrDirector || isSod} actions={entryActions} colorMap={colorMap} />
        {!locked && (isAdminOrDirector || isSod) && (
          <OpenEntryForm
            onAdd={(v) => api(`/api/work-plans/${plan.id}/entries`, 'POST', { section: 'DRIVERS_OPERATORS', ...v })}
          />
        )}
      </div>

      {/* Agenda 2 */}
      <div className="section-heading">Agenda 2: Daily Work Distribution</div>
      <SiteScopeBar
        sites={siteOptions}
        selected={activeSite}
        onSelect={setSite}
        scope={showScope ? scope : undefined}
        onScopeChange={showScope ? setScope : undefined}
      />
      <div className="card">
        <EntryList
          entries={distributionEntries}
          showManpower={true}
          locked={locked}
          canManage={isAdminOrDirector}
          canManageNodeIds={new Set(myNodes.map((n) => n.id))}
          nodes={myNodes}
          actions={entryActions}
          colorMap={colorMap}
          flatNodes={flatNodes}
          onReload={load}
        />
        {!locked && myNodes.length > 0 && (
          <WorkDistributionForm
            nodes={myNodes}
            flatNodes={flatNodes}
            onAdd={(v) => api(`/api/work-plans/${plan.id}/entries`, 'POST', { section: 'WORK_DISTRIBUTION', ...v })}
            onAddRequisition={(sectionEntryId, v) => api('/api/manpower-requisitions', 'POST', { sectionEntryId, ...v })}
          />
        )}
        {!locked && myNodes.length === 0 && (
          <p className="locked-note">
            You are not assigned as head of any unit/section. Ask Admin to assign you under "Org Chart & Heads" if
            this is incorrect.
          </p>
        )}
      </div>

      {/* Agenda 3 */}
      <div className="section-heading">Agenda 3: Other Discussions</div>
      <div className="card">
        <EntryList entries={otherEntries} showManpower={false} locked={locked} canManage={true} actions={entryActions} />
        {!locked && (
          <OpenEntryForm
            onAdd={(v) => api(`/api/work-plans/${plan.id}/entries`, 'POST', { section: 'OTHER_DISCUSSION', ...v })}
          />
        )}
      </div>

      {/* Agenda 4 — one shared TBM entry; anyone adds announcements to it */}
      <div className="section-heading">Agenda 4: Announcement</div>
      <div className="card">
        <TbmAnnouncement
          entries={announcementEntries}
          sodNames={plan.sods.map((s) => s.user.name).join(', ')}
          locked={locked}
          canRemove={(e) => isAdminOrDirector || isSod || e.createdBy?.id === userId}
          onAdd={(text) => api(`/api/work-plans/${plan.id}/entries`, 'POST', { section: 'ANNOUNCEMENT', discussionPoints: [text] })}
          onSavePoints={(e, points) =>
            points.length === 0
              ? api(`/api/work-plans/${plan.id}/entries/${e.id}`, 'DELETE')
              : api(`/api/work-plans/${plan.id}/entries/${e.id}`, 'PATCH', { discussionPoints: points })
          }
        />
      </div>
    </div>
    </PlanDateContext.Provider>
  );
}

function EntryList({
  entries,
  showManpower,
  locked,
  canManage,
  canManageNodeIds,
  nodes,
  actions,
  colorMap,
  flatNodes,
  onReload,
}: {
  entries: Entry[];
  showManpower: boolean;
  locked: boolean;
  canManage: boolean;
  canManageNodeIds?: Set<string>;
  nodes?: OrgNode[];
  actions: (e: Entry) => { onDelete: () => void; onEdit: (data: any) => void };
  colorMap?: Record<string, string>;
  flatNodes?: { id: string; name: string; depth: number }[];
  onReload?: () => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);

  if (entries.length === 0) return <p style={{ color: 'var(--text-muted)' }}>None yet.</p>;

  function renderEntry(e: Entry, hideTopicHeading?: boolean) {
    const canManageThis = canManage || (canManageNodeIds && e.orgNode && canManageNodeIds.has(e.orgNode.id));
    const { onDelete, onEdit } = actions(e);

    if (editingId === e.id) {
      return (
        <EntryEditForm
          key={e.id}
          entry={e}
          showManpower={showManpower}
          nodes={nodes || []}
          flatNodes={flatNodes || []}
          onReload={onReload || (() => {})}
          onCancel={() => setEditingId(null)}
          onSave={(data) => {
            onEdit(data);
            setEditingId(null);
          }}
        />
      );
    }

    const color = e.orgNode && colorMap ? colorMap[e.orgNode.id] : undefined;

    return (
      <div className="node-block" key={e.id} style={color ? { borderLeftColor: color } : undefined}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <h4>
              {color && (
                <span
                  title="Section color"
                  style={{
                    display: 'inline-block',
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    background: color,
                    marginRight: 7,
                  }}
                />
              )}
              {hideTopicHeading && e.orgNode ? e.orgNode.name : e.topic}
            </h4>
            {!hideTopicHeading && e.orgNode && <div className="meta">{e.orgNode.name}</div>}
            {e.createdBy && <div className="meta">Filled by {e.createdBy.name}</div>}
          </div>
          {!locked && canManageThis && (
            <span style={{ display: 'flex', gap: 6 }}>
              <button className="icon-btn" title="Edit" onClick={() => setEditingId(e.id)}>
                ✎
              </button>
              <button className="icon-btn" title="Delete" onClick={onDelete}>
                ×
              </button>
            </span>
          )}
        </div>
        {showManpower && e.items.length > 0 ? (
          <div className="table-scroll" style={{ margin: '8px 0' }}>
            <table className="plan-table">
              <thead>
                <tr>
                  <th style={{ width: 50 }}>Sl.No</th>
                  <th>Discussion (work item)</th>
                  <th>Action / Responsibility — Manpower Required</th>
                </tr>
              </thead>
              <tbody>
                {e.items.map((it, i) => (
                  <tr key={it.id}>
                    <td>{i + 1}</td>
                    <td>{it.text}</td>
                    <td>
                      {it.manpowerLines.length > 0 ? (
                        <ul style={{ margin: 0 }}>
                          {it.manpowerLines.map((m, j) => (
                            <li key={j}>{m}</li>
                          ))}
                        </ul>
                      ) : (
                        <span className="meta">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          e.discussionPoints.length > 0 && (
            <div>
              <strong>Discussion:</strong>
              <ul>
                {e.discussionPoints.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </div>
          )
        )}
        {(showManpower && e.items.length === 0 && e.manpowerLines.length > 0) || e.actionResponsible ? (
          <div>
            <strong>Action/Responsibility:</strong>
            {showManpower && e.items.length === 0 && e.manpowerLines.length > 0 && (
              <ul>
                {e.manpowerLines.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            )}
            {e.actionResponsible && <div>{e.actionResponsible}</div>}
          </div>
        ) : null}
        {showManpower && e.manpowerRequisitions.length > 0 && (
          <div>
            <strong>Manpower requisitioned:</strong>
            <ul>
              {e.manpowerRequisitions.map((r) => (
                <li key={r.id}>
                  {r.manpowerLabel} ({r.quantity}) from {r.targetOrgNode.name} —{' '}
                  <em>{requisitionStatus(r, e.workDistributionGroup?.drivers.map((d) => d.driverVehicleId) ?? [])}</em>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  // Several units can pick the exact same shared Topic (Decision 54) — each
  // still fills their own row with their own Discussion/Manpower/Action-
  // Responsibility, but showing those as fully separate top-level cards
  // repeating the same topic name read as an accidental duplicate rather
  // than several units sharing one real site. Cluster by topicId so they
  // render under one shared heading instead — a display grouping only,
  // nothing about who wrote what is merged. Only real Topic-linked entries
  // (topicId set) ever cluster; Agenda 1/3/4 and legacy free-text Agenda 2
  // entries (topicId null) always render standalone, unaffected.
  const clusters: { key: string; topic: string; items: Entry[] }[] = [];
  const clusterByTopicId = new Map<string, (typeof clusters)[number]>();
  for (const e of entries) {
    if (e.topicId) {
      let cluster = clusterByTopicId.get(e.topicId);
      if (!cluster) {
        cluster = { key: `topic-${e.topicId}`, topic: e.topic || '', items: [] };
        clusterByTopicId.set(e.topicId, cluster);
        clusters.push(cluster);
      }
      cluster.items.push(e);
    } else {
      clusters.push({ key: `entry-${e.id}`, topic: e.topic || '', items: [e] });
    }
  }

  return (
    <>
      {clusters.map((cluster) => {
        if (cluster.items.length === 1) return renderEntry(cluster.items[0]);
        return (
          <div className="card" key={cluster.key} style={{ paddingTop: 12 }}>
            <h3 style={{ marginTop: 0 }}>
              {cluster.topic} <span className="meta">— shared by {cluster.items.length} units</span>
            </h3>
            {cluster.items.map((e) => renderEntry(e, true))}
          </div>
        );
      })}
    </>
  );
}

function EntryEditForm({
  entry,
  showManpower,
  nodes,
  flatNodes,
  onReload,
  onCancel,
  onSave,
}: {
  entry: Entry;
  showManpower: boolean;
  nodes: OrgNode[];
  flatNodes: { id: string; name: string; depth: number }[];
  onReload: () => void;
  onCancel: () => void;
  onSave: (data: any) => void;
}) {
  const [topic, setTopic] = useState(entry.topic || '');
  const [projectId, setProjectId] = useState(entry.linkedTopic?.project.id || '');
  const [topicId, setTopicId] = useState(entry.topicId || '');
  const [points, setPoints] = useState<string[]>(entry.discussionPoints);
  const [items, setItems] = useState<EntryItemInput[]>(() => itemsOrLegacy(entry));
  const [action, setAction] = useState(entry.actionResponsible || '');
  const [orgNodeId, setOrgNodeId] = useState(entry.orgNode?.id || '');
  const isAgenda2 = showManpower && !!entry.orgNode;
  // An entry from before per-item entry keeps all its old manpower under its
  // first work item until someone re-sorts it.
  const legacyManpower = entry.items.length === 0 && entry.manpowerLines.length > 0;

  return (
    <div className="node-block">
      {showManpower ? (
        <div className="field">
          <label>Project &amp; Topic / Section</label>
          <ProjectTopicPicker projectId={projectId} topicId={topicId} onChangeProject={setProjectId} onChangeTopic={setTopicId} />
        </div>
      ) : (
        <div className="field">
          <label>Topic / Section</label>
          <input value={topic} onChange={(e) => setTopic(e.target.value)} />
        </div>
      )}
      {/* A Topic/Section isn't scoped to any unit — every unit can work on
          any topic. Only show a unit picker when there's an actual choice:
          the head governs more than one unit, or (Admin/Director) this
          entry currently belongs to a unit outside the editor's own. */}
      {showManpower && entry.orgNode && !(nodes.length === 1 && nodes[0].id === orgNodeId) && (
        <div className="field">
          <label>Unit / Section</label>
          <select value={orgNodeId} onChange={(e) => setOrgNodeId(e.target.value)}>
            {!nodes.some((n) => n.id === orgNodeId) && <option value={orgNodeId}>{entry.orgNode.name}</option>}
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name} ({n.type})
              </option>
            ))}
          </select>
        </div>
      )}
      {isAgenda2 ? (
        <div className="field">
          <label>Discussion (work items)</label>
          <WorkItemsEditor
            orgNodeId={orgNodeId || entry.orgNode!.id}
            topicId={topicId}
            items={items}
            onChange={setItems}
            onPickSite={(pid, tid) => {
              if (pid) setProjectId(pid);
              if (tid) setTopicId(tid);
            }}
          />
        </div>
      ) : (
        <>
          <div className="field">
            <label>Discussion</label>
            <BulletEditor values={points} onChange={setPoints} />
          </div>
          <div className="field">
            <label>Action / Responsibility</label>
            <input value={action} onChange={(e) => setAction(e.target.value)} />
          </div>
        </>
      )}
      {showManpower && entry.orgNode && (
        <RequisitionPanel
          entryId={entry.id}
          requisitions={entry.manpowerRequisitions}
          excludeOrgNodeId={orgNodeId || entry.orgNode.id}
          groupDriverVehicleIds={entry.workDistributionGroup?.drivers.map((d) => d.driverVehicleId) ?? []}
          onChanged={onReload}
        />
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          className="btn btn-primary"
          type="button"
          disabled={showManpower && !topicId}
          onClick={() =>
            onSave({
              ...(showManpower ? { topicId } : { topic: topic.trim() }),
              ...(isAgenda2 ? { items, orgNodeId } : { discussionPoints: points }),
              actionResponsible: action.trim(),
            })
          }
        >
          Save
        </button>
        <button className="btn btn-secondary" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function AttendeeRowView({
  slNo,
  a,
  editable,
  onUpdate,
  onDelete,
}: {
  slNo: number;
  a: AttendeeRow;
  editable: boolean;
  onUpdate: (data: { status?: AttendeeStatus; remark?: string }) => void;
  onDelete: () => void;
}) {
  const [remarkDraft, setRemarkDraft] = useState(a.remark || '');

  useEffect(() => {
    setRemarkDraft(a.remark || '');
  }, [a.remark]);

  // On Tour is working away from the meeting, not missing — blue, not red.
  const rowBackground =
    a.status === 'PRESENT' ? undefined : a.status === 'ON_TOUR' ? 'rgba(47, 111, 163, 0.10)' : 'rgba(176, 52, 52, 0.08)';

  return (
    <tr style={rowBackground ? { background: rowBackground } : undefined}>
      <td>{slNo}</td>
      <td>
        {a.name}
        {a.designation ? `, ${a.designation}` : ''}
      </td>
      <td>
        {editable ? (
          <select value={a.status} onChange={(e) => onUpdate({ status: e.target.value as AttendeeStatus })}>
            {Object.entries(ATTENDEE_STATUS_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        ) : (
          <span className={`tag ${a.status === 'PRESENT' ? 'tag-published' : 'tag-draft'}`}>{ATTENDEE_STATUS_LABELS[a.status]}</span>
        )}
      </td>
      <td>
        {a.status === 'PRESENT' ? (
          <span className="meta">—</span>
        ) : editable ? (
          <input
            placeholder="Reason…"
            value={remarkDraft}
            onChange={(e) => setRemarkDraft(e.target.value)}
            onBlur={() => {
              if (remarkDraft !== (a.remark || '')) onUpdate({ remark: remarkDraft });
            }}
          />
        ) : (
          a.remark || <span className="meta">—</span>
        )}
      </td>
      {editable && (
        <td>
          <button className="icon-btn" title="Remove attendee" onClick={onDelete}>
            ×
          </button>
        </td>
      )}
    </tr>
  );
}

function AttendeeForm({
  users,
  workers,
  onAdd,
}: {
  users: UserRow[];
  workers: AttendeeWorkerRow[];
  onAdd: (v: { name: string; designation: string; userId?: string; workerId?: string }) => void;
}) {
  const [selectedId, setSelectedId] = useState('');
  const [manual, setManual] = useState(false);
  const [name, setName] = useState('');
  const [designation, setDesignation] = useState('');

  if (!manual) {
    return (
      <div className="bullet-input-row" style={{ marginTop: 10 }}>
        <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
          <option value="">— Select an attendee —</option>
          <optgroup label="Management">
            {users.map((u) => (
              <option key={u.id} value={`u:${u.id}`}>
                {u.name}
                {u.designation ? `, ${u.designation}` : ''}
              </option>
            ))}
          </optgroup>
          {workers.length > 0 && (
            <optgroup label="Assistants & OJTs">
              {workers.map((w) => (
                <option key={w.id} value={`w:${w.id}`}>
                  {w.name}, {w.designation}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <button
          className="btn btn-primary"
          type="button"
          disabled={!selectedId}
          onClick={() => {
            const [kind, id] = [selectedId.slice(0, 1), selectedId.slice(2)];
            if (kind === 'w') {
              const w = workers.find((d) => d.id === id);
              if (w) onAdd({ name: w.name, designation: w.designation, workerId: w.id });
            } else {
              const u = users.find((d) => d.id === id);
              if (u) onAdd({ name: u.name, designation: u.designation || '', userId: u.id });
            }
            setSelectedId('');
          }}
        >
          Add
        </button>
        <button className="btn btn-secondary" type="button" onClick={() => setManual(true)}>
          Someone not listed…
        </button>
      </div>
    );
  }

  return (
    <div className="bullet-input-row" style={{ marginTop: 10 }}>
      <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <input placeholder="Designation" value={designation} onChange={(e) => setDesignation(e.target.value)} />
      <button
        className="btn btn-primary"
        type="button"
        onClick={() => {
          if (!name.trim()) return;
          onAdd({ name: name.trim(), designation: designation.trim() });
          setName('');
          setDesignation('');
        }}
      >
        Add
      </button>
      <button className="btn btn-secondary" type="button" onClick={() => setManual(false)}>
        Pick from list
      </button>
    </div>
  );
}

function TbmAnnouncement({
  entries,
  sodNames,
  locked,
  canRemove,
  onAdd,
  onSavePoints,
}: {
  entries: Entry[];
  sodNames: string;
  locked: boolean;
  canRemove: (e: Entry) => boolean;
  onAdd: (text: string) => Promise<unknown>;
  onSavePoints: (e: Entry, points: string[]) => Promise<unknown>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const points = entries.flatMap((e) => e.discussionPoints.map((p, i) => ({ e, i, p })));

  async function add() {
    const t = text.trim();
    if (!t) return;
    setBusy(true);
    await onAdd(t);
    setBusy(false);
    setText('');
  }

  return (
    <div className="node-block">
      <table className="plan-table" style={{ marginBottom: 10 }}>
        <tbody>
          <tr>
            <th style={{ width: 190 }}>Topic</th>
            <td>
              <strong>TBM</strong>
            </td>
          </tr>
          <tr>
            <th>Action / Responsibility</th>
            <td>{sodNames || <span className="meta">No SOD assigned for this day</span>}</td>
          </tr>
          <tr>
            <th>Discussion</th>
            <td>
              {points.length === 0 ? (
                <span className="meta">No announcements yet.</span>
              ) : (
                <ul style={{ margin: 0 }}>
                  {points.map(({ e, i, p }) => (
                    <li key={`${e.id}-${i}`} style={{ marginBottom: 4 }}>
                      {p}
                      {!locked && canRemove(e) && (
                        <button
                          className="icon-btn"
                          type="button"
                          title="Remove this announcement"
                          style={{ marginLeft: 8, width: 24, height: 24 }}
                          onClick={() => onSavePoints(e, e.discussionPoints.filter((_, j) => j !== i))}
                        >
                          ×
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </td>
          </tr>
        </tbody>
      </table>
      {!locked && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            style={{ flex: '1 1 260px' }}
            placeholder="Add an announcement…"
            value={text}
            onChange={(ev) => setText(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter') {
                ev.preventDefault();
                add();
              }
            }}
          />
          <button className="btn btn-primary" type="button" disabled={busy || !text.trim()} onClick={add}>
            {busy ? 'Adding…' : 'Add announcement'}
          </button>
        </div>
      )}
    </div>
  );
}

function OpenEntryForm({
  onAdd,
}: {
  onAdd: (v: { topic: string; discussionPoints: string[]; actionResponsible: string }) => void;
}) {
  const [topic, setTopic] = useState('');
  const [points, setPoints] = useState<string[]>([]);
  const [action, setAction] = useState('');

  return (
    <div style={{ marginTop: 12, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
      <div className="field">
        <label>Topic</label>
        <input value={topic} onChange={(e) => setTopic(e.target.value)} />
      </div>
      <div className="field">
        <label>Discussion</label>
        <BulletEditor values={points} onChange={setPoints} />
      </div>
      <div className="field">
        <label>Action / Responsibility</label>
        <input value={action} onChange={(e) => setAction(e.target.value)} />
      </div>
      <button
        className="btn btn-primary"
        type="button"
        onClick={() => {
          if (!topic.trim()) return;
          onAdd({ topic: topic.trim(), discussionPoints: points, actionResponsible: action.trim() });
          setTopic('');
          setPoints([]);
          setAction('');
        }}
      >
        Add entry
      </button>
    </div>
  );
}

type StagedRequisition = {
  key: string;
  targetOrgNodeId: string;
  targetOrgNodeName: string;
  manpowerTypeId: string;
  manpowerLabel: string;
  quantity: number;
  purpose: string;
};

// Lets a head requisition manpower from another unit right when *creating*
// the Agenda 2 entry — not just after saving it and re-opening it for edit
// (that flow still exists too, via RequisitionPanel on EntryEditForm).
// Requisitions can't actually be created until the entry itself exists (they
// carry a required sectionEntryId), so these are staged locally and only
// POSTed once the new entry has been created and its real id is known.
function StagedRequisitionPicker({
  excludeOrgNodeId,
  staged,
  onStage,
  onRemove,
}: {
  excludeOrgNodeId: string;
  staged: StagedRequisition[];
  onStage: (r: StagedRequisition) => void;
  onRemove: (key: string) => void;
}) {
  const sections = useManpowerTypeUnitOptions(excludeOrgNodeId);
  const [selectedId, setSelectedId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [purpose, setPurpose] = useState('');

  const selected = sections.flatMap((s) => s.options).find((o) => o.id === selectedId);

  return (
    <div className="field">
      <label>Requisition manpower from another unit (optional)</label>
      {staged.length > 0 && (
        <ul style={{ margin: '2px 0 8px' }}>
          {staged.map((r) => (
            <li key={r.key} style={{ marginBottom: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>
                  {r.manpowerLabel} ({r.quantity}) from <strong>{r.targetOrgNodeName}</strong>
                </span>
                <button type="button" className="icon-btn" title="Remove" onClick={() => onRemove(r.key)}>
                  ×
                </button>
              </div>
              <div className="meta" style={{ fontStyle: 'italic' }}>
                For: {r.purpose}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="bullet-input-row" style={{ flexWrap: 'wrap' }}>
        <Combobox
          sections={sections}
          value={selectedId}
          onSelect={setSelectedId}
          getLabel={(o) => o.label}
          getSearchText={(o) => `${o.label} ${o.unitName}`}
          placeholder="Search a manpower type…"
          emptyText="No manpower type matches that search."
        />
        <input
          type="number"
          min={1}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          onBlur={() => setQuantity(String(countOf(quantity)))}
          style={{ width: 70 }}
        />
        <input
          placeholder="What is this for?"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          style={{ flex: 1, minWidth: 180 }}
        />
        <button
          type="button"
          className="btn btn-secondary"
          disabled={!selected || !purpose.trim()}
          onClick={() => {
            if (!selected || !purpose.trim()) return;
            onStage({
              key: `${selected.id}-${staged.length}`,
              targetOrgNodeId: selected.orgNodeId,
              targetOrgNodeName: selected.unitName,
              manpowerTypeId: selected.manpowerTypeId,
              manpowerLabel: selected.label,
              quantity: countOf(quantity),
              purpose: purpose.trim(),
            });
            setSelectedId('');
            setQuantity('1');
            setPurpose('');
          }}
        >
          + Add requisition
        </button>
      </div>
    </div>
  );
}

function WorkDistributionForm({
  nodes,
  flatNodes,
  onAdd,
  onAddRequisition,
}: {
  nodes: OrgNode[];
  flatNodes: { id: string; name: string; depth: number }[];
  onAdd: (v: { orgNodeId: string; topicId: string; items: EntryItemInput[] }) => Promise<{ id: string } | null>;
  onAddRequisition: (
    sectionEntryId: string,
    v: { targetOrgNodeId: string; manpowerTypeId: string; quantity: number; purpose: string }
  ) => Promise<any>;
}) {
  const [nodeId, setNodeId] = useState(nodes[0]?.id || '');
  const [projectId, setProjectId] = useState('');
  const [topicId, setTopicId] = useState('');
  const [items, setItems] = useState<EntryItemInput[]>([]);
  const [stagedRequisitions, setStagedRequisitions] = useState<StagedRequisition[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!nodes.find((n) => n.id === nodeId)) setNodeId(nodes[0]?.id || '');
  }, [nodes]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit() {
    setSubmitting(true);
    const created = await onAdd({ orgNodeId: nodeId, topicId, items });
    if (created?.id) {
      for (const r of stagedRequisitions) {
        await onAddRequisition(created.id, {
          targetOrgNodeId: r.targetOrgNodeId,
          manpowerTypeId: r.manpowerTypeId,
          quantity: r.quantity,
          purpose: r.purpose,
        });
      }
      setProjectId('');
      setTopicId('');
      setItems([]);
      setStagedRequisitions([]);
    }
    setSubmitting(false);
  }

  return (
    <div style={{ marginTop: 12, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
      <div className="field">
        <label>Project &amp; Topic / Section</label>
        <ProjectTopicPicker projectId={projectId} topicId={topicId} onChangeProject={setProjectId} onChangeTopic={setTopicId} />
      </div>
      {/* A Topic/Section isn't scoped to any unit — every unit can work on
          any topic. This only needs to ask which unit files the entry when
          the head governs more than one; otherwise it's implicit. */}
      {nodes.length > 1 && (
        <div className="field">
          <label>Unit / Section</label>
          <select value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name} ({n.type})
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="field">
        <label>Discussion (work items)</label>
        {nodeId && (
          <WorkItemsEditor
            orgNodeId={nodeId}
            topicId={topicId}
            items={items}
            onChange={setItems}
            onPickSite={(pid, tid) => {
              if (pid) setProjectId(pid);
              if (tid) setTopicId(tid);
            }}
          />
        )}
      </div>
      <StagedRequisitionPicker
        excludeOrgNodeId={nodeId}
        staged={stagedRequisitions}
        onStage={(r) => setStagedRequisitions((prev) => [...prev, r])}
        onRemove={(key) => setStagedRequisitions((prev) => prev.filter((r) => r.key !== key))}
      />
      <button className="btn btn-primary" type="button" disabled={!nodeId || !topicId || submitting} onClick={submit}>
        {submitting ? 'Submitting…' : 'Submit'}
      </button>
    </div>
  );
}
