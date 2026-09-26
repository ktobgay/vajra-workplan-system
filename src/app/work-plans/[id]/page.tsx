'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { formatTime12h, toLocalISODate } from '@/lib/format';
import { buildOrgColorMap } from '@/lib/orgColors';
import { Combobox } from '@/components/Combobox';
import { driverManpowerLine } from '@/lib/driverVehicle';
import type { CurrentAttendeeStatus } from '@/lib/attendance';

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
  workDistributionGroup: { driverVehicleId: string | null } | null;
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
type ManpowerTypeRow = { id: string; label: string };
type AttendeeStatus = CurrentAttendeeStatus;
type AttendeeRow = { id: string; name: string; designation: string | null; userId: string | null; status: AttendeeStatus; remark: string | null };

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

// The Driver & Vehicle list and the unit that owns it (Mechanical).
type DriverOptions = { orgNode: { id: string; name: string } | null; drivers: { id: string; label: string }[] };

function useDriverOptions(): DriverOptions {
  const [data, setData] = useState<DriverOptions>({ orgNode: null, drivers: [] });
  useEffect(() => {
    fetch('/api/drivers/work-plan-options')
      .then((r) => r.json())
      .then((d) => setData({ orgNode: d?.orgNode ?? null, drivers: Array.isArray(d?.drivers) ? d.drivers : [] }));
  }, []);
  return data;
}

const DRIVER_OPTION_PREFIX = 'driver::';

function ManpowerPicker({ orgNodeId, values, onChange }: { orgNodeId: string; values: string[]; onChange: (v: string[]) => void }) {
  const [manpowerTypes, setManpowerTypes] = useState<ManpowerTypeRow[]>([]);
  const [manpowerTypeId, setManpowerTypeId] = useState('');
  const [manpowerCount, setManpowerCount] = useState(1);
  const driverOptions = useDriverOptions();

  useEffect(() => {
    if (!orgNodeId) return;
    fetch(`/api/manpower-types?orgNodeId=${orgNodeId}&activeOnly=1`)
      .then((r) => r.json())
      .then((d) => {
        const rows = Array.isArray(d) ? d : [];
        setManpowerTypes(rows);
        setManpowerTypeId(rows[0]?.id || '');
      });
  }, [orgNodeId]);

  // Only the unit that owns the Driver & Vehicle list gets it as its own
  // manpower; everyone else requisitions a driver & vehicle from that unit.
  const drivers =
    driverOptions.orgNode?.id === orgNodeId
      ? driverOptions.drivers
          .map((d) => ({ id: `${DRIVER_OPTION_PREFIX}${d.id}`, label: d.label }))
          .filter((d) => !values.includes(driverManpowerLine(d.label)))
      : [];
  const sections =
    drivers.length > 0
      ? [
          { label: 'Manpower types', options: manpowerTypes },
          { label: 'Drivers & Vehicles', options: drivers },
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
            placeholder={drivers.length > 0 ? 'Search a manpower type or driver & vehicle…' : 'Search or select a manpower type…'}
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
            onChange={(e) => setManpowerCount(parseInt(e.target.value, 10) || 1)}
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
              onChange([...values, driverManpowerLine(driver.label)]);
              setManpowerTypeId(manpowerTypes[0]?.id || '');
              return;
            }
            const type = manpowerTypes.find((m) => m.id === manpowerTypeId);
            if (!type) return;
            onChange([...values, `${type.label} (${manpowerCount})`]);
            setManpowerCount(1);
          }}
        >
          + Add manpower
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

// A driver & vehicle requisition is met once Mechanical has set it as the
// entry's Work Distribution group's Driver & Vehicle.
function isDriverRequisitionAssigned(r: Requisition, groupDriverVehicleId: string | null | undefined): boolean {
  return !!r.driverVehicleId && r.driverVehicleId === groupDriverVehicleId;
}

function requisitionStatus(r: Requisition, groupDriverVehicleId: string | null | undefined): string {
  if (r.driverVehicleId) return isDriverRequisitionAssigned(r, groupDriverVehicleId) ? 'Assigned' : 'Pending';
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
// The owning unit's named drivers & vehicles are offered too, in their own
// "<unit> — Drivers & Vehicles" section right after that unit's types.
type TypeUnitOption = {
  id: string;
  manpowerTypeId: string | null;
  driverVehicleId: string | null;
  orgNodeId: string;
  label: string;
  unitName: string;
};

function useManpowerTypeUnitOptions(excludeOrgNodeId: string): { label: string; options: TypeUnitOption[] }[] {
  const [allTypes, setAllTypes] = useState<{ id: string; label: string; orgNodes: { id: string; name: string }[] }[]>([]);
  const driverOptions = useDriverOptions();

  useEffect(() => {
    fetch('/api/manpower-types?activeOnly=1')
      .then((r) => r.json())
      .then((d) => setAllTypes(Array.isArray(d) ? d : []));
  }, []);

  const options: TypeUnitOption[] = allTypes.flatMap((t) =>
    t.orgNodes
      .filter((n) => n.id !== excludeOrgNodeId)
      .map((n) => ({
        id: `${t.id}::${n.id}`,
        manpowerTypeId: t.id,
        driverVehicleId: null,
        orgNodeId: n.id,
        label: t.label,
        unitName: n.name,
      }))
  );
  const unitNames = Array.from(new Set(options.map((o) => o.unitName))).sort((a, b) => a.localeCompare(b));
  const sections = unitNames.map((name) => ({ label: name, options: options.filter((o) => o.unitName === name) }));

  const owner = driverOptions.orgNode;
  if (owner && owner.id !== excludeOrgNodeId && driverOptions.drivers.length > 0) {
    const driverSection = {
      label: `${owner.name} — Drivers & Vehicles`,
      options: driverOptions.drivers.map((d) => ({
        id: `${DRIVER_OPTION_PREFIX}${d.id}`,
        manpowerTypeId: null,
        driverVehicleId: d.id,
        orgNodeId: owner.id,
        label: d.label,
        unitName: owner.name,
      })),
    };
    const ownerIndex = sections.findIndex((s) => s.label === owner.name);
    sections.splice(ownerIndex === -1 ? sections.length : ownerIndex + 1, 0, driverSection);
  }
  return sections;
}

function requisitionPlaceholder(sections: { options: TypeUnitOption[] }[]): string {
  return sections.some((s) => s.options.some((o) => o.driverVehicleId))
    ? 'Search a manpower type or driver & vehicle…'
    : 'Search a manpower type…';
}

function RequisitionPanel({
  entryId,
  requisitions,
  excludeOrgNodeId,
  groupDriverVehicleId,
  onChanged,
}: {
  entryId: string;
  requisitions: Requisition[];
  excludeOrgNodeId: string;
  groupDriverVehicleId: string | null | undefined;
  onChanged: () => void;
}) {
  const sections = useManpowerTypeUnitOptions(excludeOrgNodeId);
  const [selectedId, setSelectedId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [purpose, setPurpose] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const selected = sections.flatMap((s) => s.options).find((o) => o.id === selectedId);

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
        driverVehicleId: selected.driverVehicleId,
        quantity: selected.driverVehicleId ? 1 : quantity,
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
    setQuantity(1);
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
          {requisitions.map((r) => (
            <li key={r.id} style={{ marginBottom: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>
                  {r.manpowerLabel} ({r.quantity}) from <strong>{r.targetOrgNode.name}</strong> —{' '}
                  <em>{requisitionStatus(r, groupDriverVehicleId)}</em>
                </span>
                {r.fulfillments.length === 0 && !isDriverRequisitionAssigned(r, groupDriverVehicleId) && (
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
          ))}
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
          placeholder={requisitionPlaceholder(sections)}
          emptyText="No manpower type matches that search."
        />
        {!selected?.driverVehicleId && (
          <input
            type="number"
            min={1}
            value={quantity}
            onChange={(e) => setQuantity(parseInt(e.target.value, 10) || 1)}
            style={{ width: 70 }}
          />
        )}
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
  const [plan, setPlan] = useState<Plan | null>(null);
  const [myNodes, setMyNodes] = useState<OrgNode[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [orgTree, setOrgTree] = useState<any[]>([]);
  const [error, setError] = useState('');
  const colorMap = useMemo(() => buildOrgColorMap(orgTree), [orgTree]);
  const flatNodes = useMemo(() => flattenOrgTree(orgTree), [orgTree]);
  const [duplicating, setDuplicating] = useState(false);
  const [showDuplicateDate, setShowDuplicateDate] = useState(false);
  const [duplicateDate, setDuplicateDate] = useState('');
  const [attendeeSearch, setAttendeeSearch] = useState('');
  const [canOpenPlan, setCanOpenPlan] = useState(false);

  const userId = (session?.user as any)?.id;
  const role = (session?.user as any)?.role;
  const isAdminOrDirector = role === 'ADMIN' || role === 'DIRECTOR';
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
    fetch('/api/users').then((r) => r.json()).then((d) => setUsers(Array.isArray(d) ? d : []));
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
    setShowDuplicateDate(true);
  }

  async function confirmDuplicate() {
    if (!duplicateDate) return;
    setDuplicating(true);
    setError('');
    const sodDate = toLocalISODate(new Date());
    const res = await fetch(`/api/work-plans/${params.id}/duplicate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meetingDate: duplicateDate, sodDate }),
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
  const distributionEntries = plan.entries.filter((e) => e.section === 'WORK_DISTRIBUTION');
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
          <a className="btn btn-secondary" href={`/api/work-plans/${plan.id}/pdf`} target="_blank" rel="noreferrer">
            Export PDF
          </a>
          {canOpenPlan && !showDuplicateDate && (
            <button className="btn btn-secondary" onClick={openDuplicatePicker} disabled={duplicating}>
              Duplicate to another date
            </button>
          )}
          {canOpenPlan && showDuplicateDate && (
            <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              <input type="date" value={duplicateDate} onChange={(e) => setDuplicateDate(e.target.value)} />
              <button className="btn btn-secondary" onClick={confirmDuplicate} disabled={duplicating || !duplicateDate}>
                {duplicating ? 'Duplicating…' : 'Confirm'}
              </button>
              <button className="btn btn-secondary" onClick={() => setShowDuplicateDate(false)} disabled={duplicating}>
                Cancel
              </button>
            </span>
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
            <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>Venue: {plan.venue || '—'}</p>
          </div>
        ) : (
          <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            Venue: {plan.venue || '—'} · Start: {formatTime12h(plan.startTime) || '—'} · End: {formatTime12h(plan.endTime) || '—'}
          </p>
        )}

        <div style={{ marginTop: 10 }}>
          <div className="meta" style={{ marginBottom: 4 }}>
            Minutes prepared by (SOD) — auto-assigned from the weekly rotation, editable below:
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
        <p className="locked-note">Auto-filled from every active User, defaulting to Present. Admin or Director marks anyone who isn't.</p>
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
            onAdd={(v) => api(`/api/work-plans/${plan.id}/attendees`, 'POST', v)}
          />
        )}
      </div>
      )}

      {/* Agenda 1 */}
      <div className="section-heading">Agenda 1: Drivers and Operators Distribution</div>
      <div className="card">
        <p className="locked-note">Filled by an assigned SOD, Director, or Admin.</p>
        <EntryList entries={driversEntries} showManpower={false} locked={locked} canManage={isAdminOrDirector || isSod} actions={entryActions} colorMap={colorMap} />
        {!locked && (isAdminOrDirector || isSod) && (
          <OpenEntryForm
            onAdd={(v) => api(`/api/work-plans/${plan.id}/entries`, 'POST', { section: 'DRIVERS_OPERATORS', ...v })}
          />
        )}
      </div>

      {/* Agenda 2 */}
      <div className="section-heading">Agenda 2: Daily Work Distribution</div>
      <div className="card">
        <p className="locked-note">
          Each unit/section head fills their own row. If a unit has no head, its section head fills it instead.
          {!isAdminOrDirector && ' You only see your own unit(s)’ row(s) here — Admin/Director see every unit.'}
        </p>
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
        <p className="locked-note">Open floor — anyone can add a topic.</p>
        <EntryList entries={otherEntries} showManpower={false} locked={locked} canManage={true} actions={entryActions} />
        {!locked && (
          <OpenEntryForm
            onAdd={(v) => api(`/api/work-plans/${plan.id}/entries`, 'POST', { section: 'OTHER_DISCUSSION', ...v })}
          />
        )}
      </div>

      {/* Agenda 4 */}
      <div className="section-heading">Agenda 4: Announcement</div>
      <div className="card">
        <p className="locked-note">Open floor — anyone can add an announcement topic.</p>
        <EntryList entries={announcementEntries} showManpower={false} locked={locked} canManage={true} actions={entryActions} />
        {!locked && (
          <OpenEntryForm
            onAdd={(v) => api(`/api/work-plans/${plan.id}/entries`, 'POST', { section: 'ANNOUNCEMENT', ...v })}
          />
        )}
      </div>
    </div>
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
        {e.discussionPoints.length > 0 && (
          <div>
            <strong>Discussion:</strong>
            <ul>
              {e.discussionPoints.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          </div>
        )}
        {(showManpower && e.manpowerLines.length > 0) || e.actionResponsible ? (
          <div>
            <strong>Action/Responsibility:</strong>
            {showManpower && e.manpowerLines.length > 0 && (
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
                  <em>{requisitionStatus(r, e.workDistributionGroup?.driverVehicleId)}</em>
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
  const [manpower, setManpower] = useState<string[]>(entry.manpowerLines);
  const [action, setAction] = useState(entry.actionResponsible || '');
  const [orgNodeId, setOrgNodeId] = useState(entry.orgNode?.id || '');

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
      <div className="field">
        <label>Discussion</label>
        <BulletEditor values={points} onChange={setPoints} />
      </div>
      {showManpower && entry.orgNode ? (
        <div className="field">
          <label>Action / Responsibility — Manpower Required</label>
          <ManpowerPicker orgNodeId={orgNodeId || entry.orgNode.id} values={manpower} onChange={setManpower} />
        </div>
      ) : (
        <div className="field">
          <label>Action / Responsibility</label>
          <input value={action} onChange={(e) => setAction(e.target.value)} />
        </div>
      )}
      {showManpower && entry.orgNode && (
        <RequisitionPanel
          entryId={entry.id}
          requisitions={entry.manpowerRequisitions}
          excludeOrgNodeId={orgNodeId || entry.orgNode.id}
          groupDriverVehicleId={entry.workDistributionGroup?.driverVehicleId}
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
              discussionPoints: points,
              manpowerLines: manpower,
              actionResponsible: action.trim(),
              ...(showManpower && entry.orgNode ? { orgNodeId } : {}),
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
  onAdd,
}: {
  users: UserRow[];
  onAdd: (v: { name: string; designation: string; userId?: string }) => void;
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
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
              {u.designation ? `, ${u.designation}` : ''}
            </option>
          ))}
        </select>
        <button
          className="btn btn-primary"
          type="button"
          disabled={!selectedId}
          onClick={() => {
            const u = users.find((d) => d.id === selectedId);
            if (!u) return;
            onAdd({ name: u.name, designation: u.designation || '', userId: u.id });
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
  manpowerTypeId: string | null;
  driverVehicleId: string | null;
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
  const [quantity, setQuantity] = useState(1);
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
          placeholder={requisitionPlaceholder(sections)}
          emptyText="No manpower type matches that search."
        />
        {!selected?.driverVehicleId && (
          <input
            type="number"
            min={1}
            value={quantity}
            onChange={(e) => setQuantity(parseInt(e.target.value, 10) || 1)}
            style={{ width: 70 }}
          />
        )}
        <input
          placeholder="What is this for?"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          style={{ flex: 1, minWidth: 180 }}
        />
        <button
          type="button"
          className="btn btn-secondary"
          disabled={!selected || !purpose.trim() || (!!selected.driverVehicleId && staged.some((r) => r.driverVehicleId))}
          title={
            selected?.driverVehicleId && staged.some((r) => r.driverVehicleId)
              ? 'A Work Distribution group holds one Driver & Vehicle — only one can be requisitioned per entry.'
              : undefined
          }
          onClick={() => {
            if (!selected || !purpose.trim()) return;
            onStage({
              key: `${selected.id}-${staged.length}`,
              targetOrgNodeId: selected.orgNodeId,
              targetOrgNodeName: selected.unitName,
              manpowerTypeId: selected.manpowerTypeId,
              driverVehicleId: selected.driverVehicleId,
              manpowerLabel: selected.label,
              quantity: selected.driverVehicleId ? 1 : quantity,
              purpose: purpose.trim(),
            });
            setSelectedId('');
            setQuantity(1);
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
  onAdd: (v: {
    orgNodeId: string;
    topicId: string;
    discussionPoints: string[];
    manpowerLines: string[];
  }) => Promise<{ id: string } | null>;
  onAddRequisition: (
    sectionEntryId: string,
    v: { targetOrgNodeId: string; manpowerTypeId: string | null; driverVehicleId: string | null; quantity: number; purpose: string }
  ) => Promise<any>;
}) {
  const [nodeId, setNodeId] = useState(nodes[0]?.id || '');
  const [projectId, setProjectId] = useState('');
  const [topicId, setTopicId] = useState('');
  const [points, setPoints] = useState<string[]>([]);
  const [manpower, setManpower] = useState<string[]>([]);
  const [stagedRequisitions, setStagedRequisitions] = useState<StagedRequisition[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!nodes.find((n) => n.id === nodeId)) setNodeId(nodes[0]?.id || '');
  }, [nodes]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit() {
    setSubmitting(true);
    const created = await onAdd({
      orgNodeId: nodeId,
      topicId,
      discussionPoints: points,
      manpowerLines: manpower,
    });
    if (created?.id) {
      for (const r of stagedRequisitions) {
        await onAddRequisition(created.id, {
          targetOrgNodeId: r.targetOrgNodeId,
          manpowerTypeId: r.manpowerTypeId,
          driverVehicleId: r.driverVehicleId,
          quantity: r.quantity,
          purpose: r.purpose,
        });
      }
      setProjectId('');
      setTopicId('');
      setPoints([]);
      setManpower([]);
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
        <BulletEditor values={points} onChange={setPoints} />
      </div>
      <div className="field">
        <label>Action / Responsibility — Manpower Required</label>
        {nodeId && <ManpowerPicker orgNodeId={nodeId} values={manpower} onChange={setManpower} />}
      </div>
      <StagedRequisitionPicker
        excludeOrgNodeId={nodeId}
        staged={stagedRequisitions}
        onStage={(r) => setStagedRequisitions((prev) => [...prev, r])}
        onRemove={(key) => setStagedRequisitions((prev) => prev.filter((r) => r.key !== key))}
      />
      <button className="btn btn-primary" type="button" disabled={!nodeId || !topicId || submitting} onClick={submit}>
        {submitting ? 'Adding…' : 'Add entry for this unit/section'}
      </button>
    </div>
  );
}
