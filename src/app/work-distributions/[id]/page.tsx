'use client';

import { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import PdfButtons from '@/components/PdfButtons';
import UnassignedWorkers from '@/components/UnassignedWorkers';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { buildOrgColorMap, readableTextColor } from '@/lib/orgColors';
import { Combobox } from '@/components/Combobox';
import { issuedQuantity, requisitionStatus, toolCost, usedQuantity, type ToolRequisitionQty } from '@/lib/toolRequisition';
import { DRIVER_OWNER_UNIT_NAME, driverVehicleLabel } from '@/lib/driverVehicle';
import { toLocalISODate } from '@/lib/format';
import { REGULAR_DAY_HOURS, rowHours, shareToHours, workerPay } from '@/lib/otWages';
import SendWorkerButton from '@/components/SendWorkerButton';

// The distribution's date, for hiding workers/drivers the SOD marked Absent/Leave that day.
const DistDateContext = createContext('');

type OrgNode = { id: string; name: string; type: string };
type DriverRow = { id: string; driverName: string; vehicle: string | null; unavailable?: boolean };
type WorkerRow = {
  id: string;
  name: string;
  designation: string;
  onLongLeave: boolean;
  unavailable?: boolean;
  reservedHere?: boolean;
  reservedFor?: string | null;
};
type ToolOption = {
  id: string;
  name: string;
  specification?: string | null;
  unit?: string | null;
  quantity: number | null;
  checkedOutCount: number;
  orgNode: { id: string; name: string } | null;
};

type PlanEntry = {
  id: string;
  section: string;
  topic: string | null;
  discussionPoints: string[];
  manpowerLines: string[];
  orgNode: { id: string; name: string } | null;
};

type GroupWorker = {
  id: string;
  onLeave: boolean;
  wage: number | null;
  otNormalWage: number | null;
  otOddWage: number | null;
  otHours: number | null;
  halfDay: boolean;
  requisitionId: string | null;
  requisition: { targetOrgNodeId: string; targetOrgNode: { name: string } } | null;
  worker: { id: string; name: string; designation: string; category?: 'TECHNICIAN' | 'MSW' | null };
  // Ad-hoc day-end move: this row's fraction of the worker's single daily wage,
  // where it came from, and whether the receiving head has accepted it yet.
  share: number;
  transferFromGroupId: string | null;
  transferFromLabel: string | null;
  transferStatus: 'PENDING' | 'ACCEPTED' | null;
  sentTo: { label: string; share: number; status: 'PENDING' | 'ACCEPTED' | null }[];
};
type GroupTool = ToolRequisitionQty & { id: string; rate: number | null; tool: ToolOption };
type Group = {
  id: string;
  orgNode: OrgNode;
  siteLocation: string;
  remarks: string[];
  outOfArea: boolean;
  driverVehicles: DriverRow[];
  createdBy: { id: string; name: string } | null;
  workers: GroupWorker[];
  tools: GroupTool[];
  sourceEntry: { id: string; manpowerLines: string[]; topicId: string | null } | null;
  // Another unit's group, shown only because this head dispatched some of its
  // workers by requisition — workers limited to those, no tools.
  dispatchedOnly: boolean;
  // This group's Driver & Vehicle requests to Mechanical — each pending until
  // Mechanical assigns it (it then appears in driverVehicles).
  driverRequests: { id: string; driverVehicleId: string | null; manpowerLabel: string }[];
  // Drivers Mechanical named as labour in the Work Plan — filled in from the
  // plan automatically (not Workers, not editable here, no wage/OT).
  plannedDrivers: {
    id: string;
    name: string;
    designation: string;
    hours: number;
    otHours: number | null;
    wage: number | null;
    otNormalWage: number | null;
    otOddWage: number | null;
  }[];
};

type Dist = {
  id: string;
  projectName: string;
  distributionDate: string;
  status: 'DRAFT' | 'PUBLISHED';
  compiledByUserId: string | null;
  compiledBy: { id: string; name: string } | null;
  workPlan: { id: string; meetingDate: string } | null;
  groups: Group[];
  workerAssignments: Record<string, { siteLocation: string; orgNodeName: string }>;
  transferTargets: { id: string; label: string }[];
  // Mechanical — owns the Driver & Vehicle list, so only its groups set a
  // driver directly; every other unit's choice is a request to it.
  driverOwnerNodeId: string | null;
};

// "Plan" is what the roster looks like when it's drawn up the day before:
// who goes where and what's requested. "Day-end" adds what's only filled in
// after the work day — wage, half day, OT, leave, and what Store &
// Procurement actually issued/got back.
type RosterView = 'plan' | 'dayEnd';

function money(n: number) {
  return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** "Item name — specification", so same-name items with different specs can be told apart. */
function itemLabel(t: { name: string; specification?: string | null }) {
  return t.specification ? `${t.name} — ${t.specification}` : t.name;
}

/** A driver named as labour, in the shape the worker pay rule takes. */
function driverPayInput(d: { hours: number; otHours: number | null; wage: number | null; otNormalWage: number | null; otOddWage: number | null }) {
  return { wage: d.wage, otNormalWage: d.otNormalWage, otOddWage: d.otOddWage, otHours: d.otHours, halfDay: false, share: d.hours / REGULAR_DAY_HOURS };
}

function workerExpenseAmount(w: GroupWorker): number | null {
  return workerPay(w);
}

function parseManpowerLine(line: string): { label: string; count: number } | null {
  const m = /^(.*?)\s*\((\d+)\)\s*$/.exec(line.trim());
  if (!m) return null;
  return { label: m[1].trim(), count: parseInt(m[2], 10) };
}

// `count: null` marks a designation that's actually working in this group but
// was never part of the formal "Manpower Required" checklist (added ad-hoc via
// "Add worker") — shown alongside the requested types so nothing present in
// the group is silently missing from the summary, just without a target count
// or shortfall highlighting since there was nothing to fall short of.
//
// A line names either a manpower type ("Carpenter (2)", met by workers of that
// designation) or a specific person — a driver Mechanical listed as labour
// ("Phub Wangdi (1)", met by that worker — or automatically, when they're a
// driver filled in from the plan, see plannedDrivers). Each worker counts
// toward one line only: their own name first, then their designation.
function computeManpowerProgress(required: string[], workers: GroupWorker[], plannedDriverNames: string[] = []) {
  const key = (s: string) => s.trim().toLowerCase();
  // Several work items can each need the same type — one chip with the total.
  const totals = new Map<string, { label: string; count: number }>();
  for (const line of required) {
    const parsed = parseManpowerLine(line);
    if (!parsed) continue;
    const existing = totals.get(key(parsed.label));
    if (existing) existing.count += parsed.count;
    else totals.set(key(parsed.label), { ...parsed });
  }
  const parsedRequired = Array.from(totals.values());
  const requiredKeys = new Set(totals.keys());

  const addedByKey = new Map<string, number>();
  const extraCounts = new Map<string, number>();
  for (const name of plannedDriverNames) {
    if (requiredKeys.has(key(name))) addedByKey.set(key(name), (addedByKey.get(key(name)) ?? 0) + 1);
  }
  for (const w of workers) {
    const match = [key(w.worker.name), key(w.worker.designation)].find((k) => requiredKeys.has(k));
    if (match) addedByKey.set(match, (addedByKey.get(match) ?? 0) + 1);
    else if (w.worker.designation.trim()) {
      const label = w.worker.designation.trim();
      extraCounts.set(label, (extraCounts.get(label) ?? 0) + 1);
    }
  }

  const progress = parsedRequired.map(({ label, count }) => {
    const added = addedByKey.get(key(label)) ?? 0;
    return { label, count: count as number | null, added, outstanding: Math.max(count - added, 0) };
  });
  const extra = Array.from(extraCounts, ([label, added]) => ({ label, count: null as number | null, added, outstanding: 0 }));

  return [...progress, ...extra];
}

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

export default function WorkDistributionDetailPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const { data: session } = useSession();
  const [dist, setDist] = useState<Dist | null>(null);
  const [myNodes, setMyNodes] = useState<OrgNode[]>([]);
  const [planEntries, setPlanEntries] = useState<PlanEntry[]>([]);
  const [orgTree, setOrgTree] = useState<any[]>([]);
  const [toolOptions, setToolOptions] = useState<ToolOption[]>([]);
  const [drivers, setDrivers] = useState<DriverRow[]>([]);
  const [error, setError] = useState('');
  const [chosenView, setChosenView] = useState<RosterView | null>(null);
  const colorMap = useMemo(() => buildOrgColorMap(orgTree), [orgTree]);

  const userId = (session?.user as any)?.id;
  const role = (session?.user as any)?.role;
  const isAdminOrDirector = role === 'ADMIN' || role === 'DIRECTOR';
  const locked = dist?.status === 'PUBLISHED';
  const canPublish = isAdminOrDirector || dist?.compiledByUserId === userId;

  const load = useCallback(async () => {
    const res = await fetch(`/api/work-distributions/${params.id}`);
    if (res.ok) setDist(await res.json());
  }, [params.id]);

  // Shared across every group's tool picker so checked-out-quantity stays
  // accurate everywhere — a per-form fetch-on-mount goes stale the moment any
  // group (including this one) claims or returns a tool, since nothing tells
  // an already-mounted picker to refetch.
  const loadToolOptions = useCallback(async () => {
    const res = await fetch('/api/tools-equipment?activeOnly=1');
    if (res.ok) setToolOptions(await res.json());
  }, []);

  useEffect(() => {
    load();
    loadToolOptions();
    fetch('/api/org/my-nodes').then((r) => r.json()).then((d) => setMyNodes(Array.isArray(d) ? d : []));
    fetch('/api/org').then((r) => r.json()).then((d) => setOrgTree(Array.isArray(d) ? d : []));
  }, [load, loadToolOptions]);

  const distDateForDrivers = dist?.distributionDate?.slice(0, 10);
  useEffect(() => {
    if (!distDateForDrivers) return;
    fetch(`/api/drivers?activeOnly=1&date=${distDateForDrivers}`).then((r) => r.json()).then((d) => setDrivers(Array.isArray(d) ? d : []));
  }, [distDateForDrivers]);

  useEffect(() => {
    if (!dist?.workPlan?.id) return;
    fetch(`/api/work-plans/${dist.workPlan.id}`)
      .then((r) => r.json())
      .then((plan) => setPlanEntries(Array.isArray(plan?.entries) ? plan.entries : []));
  }, [dist?.workPlan?.id]);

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
    await Promise.all([load(), loadToolOptions()]);
    return res.json();
  }

  if (!dist) return <p>Loading…</p>;

  const myNodeIds = new Set(myNodes.map((n) => n.id));
  const usedEntryIds = new Set(dist.groups.map((g) => g.sourceEntry?.id).filter(Boolean));
  const availableEntries = planEntries.filter(
    (e) => e.section === 'WORK_DISTRIBUTION' && e.orgNode && myNodeIds.has(e.orgNode.id) && !usedEntryIds.has(e.id)
  );
  // A worker can only be dispatched to one group per day — a duplicated
  // Work Plan carries yesterday's assignments over verbatim, so a worker who
  // has since actually moved to a different site still shows up "taken" on
  // today's roster until someone edits it. Rather than just silently hiding
  // an already-assigned worker from every other group's picker (which is
  // hard to tell apart from "not on this unit's roster at all"), track
  // *where* each already-assigned worker currently sits today so the picker
  // can show it directly — see AddWorkerForm below. Comes from the API, since
  // a head no longer sees other units' groups.
  const workerAssignments = new Map(Object.entries(dist.workerAssignments));

  // Day-end from the work date itself onwards (that's when wages/OT get
  // filled in), Plan before it — either can be picked any time.
  const view: RosterView = chosenView ?? (toLocalISODate(new Date()) >= dist.distributionDate.slice(0, 10) ? 'dayEnd' : 'plan');

  // Continuous Sl.No numbering across the whole document — unaffected by the
  // same-Topic clustering below, each group keeps its own printed-roster
  // numbering exactly as before.
  // Each worker's regular hours across every site today — what "Send to…"
  // can still pass on is whatever is left of the 8-hour day.
  const dayHoursByWorker = new Map<string, number>();
  for (const g of dist.groups) {
    for (const w of g.workers) dayHoursByWorker.set(w.worker.id, (dayHoursByWorker.get(w.worker.id) ?? 0) + rowHours(w));
  }

  let runningSlNo = 0;
  const groupsWithSlNos = dist.groups.map((g) => {
    const start = runningSlNo + 1;
    runningSlNo += Math.max(g.workers.length + g.plannedDrivers.length, 1);
    return { group: g, start };
  });

  // Two (or more) units can pick the exact same Project Topic in Agenda 2
  // (see the shared Project/Topic model), each creating their own separate
  // WorkDistributionGroup — same site, different unit, own manpower/tools/OT
  // fully independent per head. On screen those used to render as fully
  // separate top-level cards repeating the same site name; cluster them by
  // shared topicId so they show under one combined heading instead, while
  // each unit's own sub-card stays exactly as independently editable as
  // before. Only real Topic-linked groups (topicId set) are ever clustered —
  // legacy free-text entries (topicId null) never auto-merge on text
  // coincidence, always render standalone.
  const clusters: { key: string; siteLocation: string; items: { group: Group; start: number }[] }[] = [];
  const clusterByTopicId = new Map<string, (typeof clusters)[number]>();
  for (const item of groupsWithSlNos) {
    const topicId = item.group.sourceEntry?.topicId;
    if (topicId) {
      let cluster = clusterByTopicId.get(topicId);
      if (!cluster) {
        cluster = { key: `topic-${topicId}`, siteLocation: item.group.siteLocation, items: [] };
        clusterByTopicId.set(topicId, cluster);
        clusters.push(cluster);
      }
      cluster.items.push(item);
    } else {
      clusters.push({ key: `group-${item.group.id}`, siteLocation: item.group.siteLocation, items: [item] });
    }
  }

  return (
    <DistDateContext.Provider value={dist.distributionDate.slice(0, 10)}>
    <div>
      <div className="top-actions">
        <div>
          <h1>
            {dist.projectName} —{' '}
            {new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(
              new Date(dist.distributionDate)
            )}
          </h1>
          <span className={`tag ${dist.status === 'PUBLISHED' ? 'tag-published' : 'tag-draft'}`}>{dist.status}</span>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {dist.workPlan && (
            <a className="btn btn-secondary" href={`/work-plans/${dist.workPlan.id}`}>
              ← Work Plan for this day
            </a>
          )}
          <PdfButtons href={`/api/work-distributions/${dist.id}/pdf`} label="Export PDF" title="Work Distribution PDF" />
          <a className="btn btn-secondary" href={`/work-report/${dist.id}`}>
            Work Report for this day →
          </a>
          {canPublish && (
            <button
              className="btn btn-gold"
              onClick={() => api(`/api/work-distributions/${dist.id}/publish`, 'POST', { status: locked ? 'DRAFT' : 'PUBLISHED' })}
            >
              {locked ? 'Reopen for editing' : 'Publish & Lock'}
            </button>
          )}
          {isAdminOrDirector && (
            <button
              className="btn btn-danger"
              onClick={async () => {
                if (!confirm('Delete this Work Distribution permanently? This cannot be undone.')) return;
                const res = await fetch(`/api/work-distributions/${dist.id}`, { method: 'DELETE' });
                if (res.ok) router.push('/work-distributions');
                else setError('Failed to delete this roster.');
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

      {dist.compiledBy && (
        <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>Compiled by: {dist.compiledBy.name}</p>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', margin: '4px 0 14px' }}>
        <div role="tablist" aria-label="Roster view" style={{ display: 'inline-flex', gap: 4 }}>
          {(
            [
              ['plan', 'Plan'],
              ['dayEnd', 'Day-end entry'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={view === value}
              className={`btn ${view === value ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setChosenView(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="meta">
          {view === 'plan'
            ? 'Who goes where, and the materials requested. Switch to Day-end entry after the work day to fill in hours, OT and leave, and see what was issued and returned.'
            : `Hours (${REGULAR_DAY_HOURS} h = full daily wage, e.g. 4 h for a half day), OT and leave for the day, plus what Store & Procurement issued and got back.`}
        </span>
      </div>

      <UnassignedWorkers date={dist.distributionDate.slice(0, 10)} refreshKey={dist} />

      {groupsWithSlNos.length === 0 && <p style={{ color: 'var(--text-muted)' }}>No groups yet.</p>}

      {clusters.map((cluster) => {
        const cards = cluster.items.map(({ group, start }) => (
          <GroupCard
            key={group.id}
            group={group}
            startSlNo={start}
            locked={locked}
            dayEnd={view === 'dayEnd'}
            color={colorMap[group.orgNode.id]}
            canEdit={myNodeIds.has(group.orgNode.id)}
            canEditPayFor={(w) =>
              isAdminOrDirector || (w.requisitionId ? myNodeIds.has(w.requisition?.targetOrgNodeId || '') : myNodeIds.has(group.orgNode.id))
            }
            hideSiteHeading={cluster.items.length > 1}
            workerAssignments={workerAssignments}
            transferTargets={dist.transferTargets.filter((t) => t.id !== group.id)}
            dayHoursByWorker={dayHoursByWorker}
            onSendWorker={(rowId, toGroupId) =>
              api(`/api/work-distributions/${dist.id}/groups/${group.id}/workers/${rowId}/transfer`, 'POST', { toGroupId })
            }
            onAnswerTransfer={(rowId, answer) =>
              api(`/api/work-distributions/${dist.id}/groups/${group.id}/workers/${rowId}`, 'PATCH', { transfer: answer })
            }
            toolOptions={toolOptions}
            drivers={drivers}
            isDriverOwnerUnit={group.orgNode.id === dist.driverOwnerNodeId}
            onSetDriver={(change) => api(`/api/work-distributions/${dist.id}/groups/${group.id}`, 'PATCH', change)}
            onDeleteGroup={() => api(`/api/work-distributions/${dist.id}/groups/${group.id}`, 'DELETE')}
            onToggleOutOfArea={(outOfArea) => api(`/api/work-distributions/${dist.id}/groups/${group.id}`, 'PATCH', { outOfArea })}
            onAddWorker={(workerId) => api(`/api/work-distributions/${dist.id}/groups/${group.id}/workers`, 'POST', { workerId })}
            onToggleLeave={(rowId, onLeave) =>
              api(`/api/work-distributions/${dist.id}/groups/${group.id}/workers/${rowId}`, 'PATCH', { onLeave })
            }
            onRemoveWorker={(rowId) => api(`/api/work-distributions/${dist.id}/groups/${group.id}/workers/${rowId}`, 'DELETE')}
            onUpdateWorkerExpense={(rowId, data) =>
              api(`/api/work-distributions/${dist.id}/groups/${group.id}/workers/${rowId}`, 'PATCH', data)
            }
            onUpdateDriverDay={(driverVehicleId, data) =>
              api(`/api/work-distributions/${dist.id}/groups/${group.id}/drivers/${driverVehicleId}/day`, 'PATCH', data)
            }
            onAddTool={(toolId, quantityRequested) =>
              api(`/api/work-distributions/${dist.id}/groups/${group.id}/tools`, 'POST', { toolId, quantityRequested })
            }
            onRemoveTool={(rowId) => api(`/api/work-distributions/${dist.id}/groups/${group.id}/tools/${rowId}`, 'DELETE')}
            onUpdateToolQuantity={(rowId, quantityRequested) =>
              api(`/api/work-distributions/${dist.id}/groups/${group.id}/tools/${rowId}`, 'PATCH', { quantityRequested })
            }
            onUpdateToolRate={(rowId, rate) => api(`/api/work-distributions/${dist.id}/groups/${group.id}/tools/${rowId}`, 'PATCH', { rate })}
          />
        ));

        if (cluster.items.length === 1) return cards;

        return (
          <div className="card" key={cluster.key} style={{ paddingTop: 12 }}>
            <h3 style={{ marginTop: 0 }}>
              {cluster.siteLocation} <span className="meta">— shared by {cluster.items.length} units</span>
            </h3>
            {cards}
          </div>
        );
      })}

      {!locked && (
        <AddGroupForm
          entries={availableEntries}
          drivers={drivers}
          driverOwnerNodeId={dist.driverOwnerNodeId}
          onAdd={(v) => api(`/api/work-distributions/${dist.id}/groups`, 'POST', v)}
        />
      )}
      {!locked && myNodes.length === 0 && (
        <p className="locked-note">
          You are not assigned as head of any unit/section. Ask Admin to assign you under "Org Chart & Heads" if
          this is incorrect.
        </p>
      )}

      <div className="card">
      </div>
    </div>
    </DistDateContext.Provider>
  );
}

function ManpowerChecklist({
  required,
  workers,
  plannedDriverNames,
}: {
  required: string[];
  workers: GroupWorker[];
  plannedDriverNames: string[];
}) {
  const progress = computeManpowerProgress(required, workers, plannedDriverNames);
  if (progress.length === 0) return null;

  return (
    <div style={{ margin: '8px 0' }}>
      <div className="meta" style={{ marginBottom: 4 }}>
        Manpower:
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {progress.map(({ label, count, added, outstanding }, i) =>
          count === null ? (
            <span
              key={i}
              className="tag"
              title="Added to this group but not part of the original Manpower Required checklist"
              style={{ background: 'var(--color-neutral-sand)', color: 'var(--text-muted)' }}
            >
              {label}: {added}
            </span>
          ) : (
            <span
              key={i}
              className="tag"
              style={{
                background: outstanding === 0 ? 'var(--color-neutral-sand)' : '#fdf0ee',
                color: outstanding === 0 ? 'var(--color-primary-brown)' : '#b03434',
              }}
            >
              {label}: {added}/{count}
            </span>
          )
        )}
      </div>
    </div>
  );
}

function GroupCard({
  group,
  startSlNo,
  locked,
  dayEnd,
  color,
  canEdit,
  canEditPayFor,
  hideSiteHeading,
  workerAssignments,
  transferTargets,
  dayHoursByWorker,
  onSendWorker,
  onAnswerTransfer,
  toolOptions,
  drivers,
  isDriverOwnerUnit,
  onSetDriver,
  onDeleteGroup,
  onToggleOutOfArea,
  onAddWorker,
  onToggleLeave,
  onRemoveWorker,
  onUpdateWorkerExpense,
  onUpdateDriverDay,
  onAddTool,
  onRemoveTool,
  onUpdateToolQuantity,
  onUpdateToolRate,
}: {
  group: Group;
  startSlNo: number;
  locked: boolean;
  dayEnd: boolean;
  color?: string;
  canEdit: boolean;
  // A worker dispatched here via a Manpower Requisition is still paid by
  // their own dispatching unit — this may return false for some rows even
  // when `canEdit` (the group's own head) is true.
  canEditPayFor: (w: GroupWorker) => boolean;
  hideSiteHeading?: boolean;
  workerAssignments: Map<string, { siteLocation: string; orgNodeName: string }>;
  transferTargets: { id: string; label: string }[];
  dayHoursByWorker: Map<string, number>;
  onSendWorker: (rowId: string, toGroupId: string) => void;
  onAnswerTransfer: (rowId: string, answer: 'accept' | 'reject') => void;
  toolOptions: ToolOption[];
  drivers: DriverRow[];
  isDriverOwnerUnit: boolean;
  onSetDriver: (change: { addDriverVehicleId: string } | { removeDriverVehicleId: string }) => void;
  onDeleteGroup: () => void;
  onToggleOutOfArea: (outOfArea: boolean) => void;
  onAddWorker: (workerId: string) => void;
  onToggleLeave: (rowId: string, onLeave: boolean) => void;
  onRemoveWorker: (rowId: string) => void;
  onUpdateWorkerExpense: (rowId: string, data: { otHours?: string; hours?: string }) => void;
  onUpdateDriverDay: (driverVehicleId: string, data: { otHours?: string; hours?: string }) => void;
  onAddTool: (toolId: string, quantityRequested: number) => void;
  onRemoveTool: (rowId: string) => void;
  onUpdateToolQuantity: (rowId: string, quantityRequested: number) => void;
  onUpdateToolRate: (rowId: string, rate: string) => void;
}) {
  const headerStyle = color ? { background: color, color: readableTextColor(color) } : undefined;

  return (
    <div className="node-block" style={color ? { borderLeftColor: color } : undefined}>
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
            {hideSiteHeading ? group.orgNode.name : (
              <>
                {group.siteLocation} <span className="meta">— {group.orgNode.name}</span>
              </>
            )}
            {group.outOfArea && (
              <span className="tag tag-draft" style={{ marginLeft: 8, fontSize: 11 }}>
                Out of area
              </span>
            )}
          </h4>
          <DriverField group={group} drivers={drivers} isOwnerUnit={isDriverOwnerUnit} editable={!locked && canEdit} onSet={onSetDriver} />
          {group.createdBy && <div className="meta">Filled by {group.createdBy.name}</div>}
        </div>
        {!locked && canEdit && (
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="icon-btn"
              onClick={() => onToggleOutOfArea(!group.outOfArea)}
              title={group.outOfArea ? 'Mark as local (not out of area)' : 'Mark as out of area (meals/lodging provided)'}
            >
              {group.outOfArea ? '🏠' : '🚌'}
            </button>
            <button className="icon-btn" onClick={onDeleteGroup} title="Delete this group">
              ×
            </button>
          </div>
        )}
      </div>

      {group.remarks.length > 0 && (
        <ul>
          {group.remarks.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      )}


      {group.sourceEntry && !group.dispatchedOnly && (
        <ManpowerChecklist
          required={group.sourceEntry.manpowerLines}
          workers={group.workers}
          plannedDriverNames={group.plannedDrivers.map((d) => d.name)}
        />
      )}

      <div className="table-scroll" style={{ marginTop: 10 }}>
      <table className="plan-table">
        <thead>
          <tr>
            <th style={{ width: 60, ...headerStyle }}>Sl.No</th>
            <th style={headerStyle}>Name</th>
            <th style={headerStyle}>Designation</th>
            {dayEnd && (
              <>
                <th style={headerStyle} title={`Regular hours worked at this site — ${REGULAR_DAY_HOURS} h is the full daily wage; fewer hours are paid pro-rata (e.g. 4 h = half day)`}>
                  Regular Hours
                </th>
                <th style={headerStyle} title="Daily wage from Master Data">Wage</th>
                <th style={headerStyle} title="Technicians only — per-hour rate for OT hours 1 to 5, from Master Data">
                  Normal OT / hr
                </th>
                <th style={headerStyle} title="Technicians only — per-hour rate for OT hours after the 5th, from Master Data">
                  Odd OT / hr
                </th>
                <th style={headerStyle} title="OT hours worked today — hours 1 to 5 at the Normal OT rate, every hour after at the Odd OT rate">
                  OT Hrs
                </th>
                <th style={headerStyle}>Amount</th>
              </>
            )}
            {!locked && canEdit && <th style={headerStyle}></th>}
          </tr>
        </thead>
        <tbody>
          {group.workers.map((w, i) => {
            const amount = workerExpenseAmount(w);
            const canEditPay = canEditPayFor(w);
            return (
              <tr key={w.id} style={w.onLeave ? { color: '#c0392b' } : undefined}>
                <td>{startSlNo + i}</td>
                <td>
                  {w.worker.name}
                  {w.transferFromLabel && (
                    <div className="meta">
                      {w.transferStatus === 'PENDING' ? 'Sent here from' : 'Moved here from'} {w.transferFromLabel}
                      {w.transferStatus === 'PENDING' && ' — awaiting acceptance'}
                    </div>
                  )}
                  {w.sentTo.map((s, k) => (
                    <div key={k} className="meta">
                      {shareToHours(s.share)} h sent to {s.label}
                      {s.status === 'PENDING' && ' (awaiting acceptance)'}
                    </div>
                  ))}
                  {w.requisition && (
                    <div className="meta" title="Dispatched here via a Manpower Requisition — wage/OT/half-day stay controlled by their own unit">
                      from {w.requisition.targetOrgNode.name}
                    </div>
                  )}
                </td>
                <td>{w.worker.designation}</td>
                {dayEnd && (
                  <>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {!locked && canEditPay && w.transferStatus !== 'PENDING' ? (
                    <input
                      type="number"
                      min={0}
                      max={REGULAR_DAY_HOURS}
                      step={0.5}
                      defaultValue={rowHours(w)}
                      key={`${w.id}-h-${w.share}-${w.halfDay}`}
                      onBlur={(e) => {
                        if (e.target.value !== '' && Number(e.target.value) !== rowHours(w)) onUpdateWorkerExpense(w.id, { hours: e.target.value });
                      }}
                      title={`Regular hours at this site — ${REGULAR_DAY_HOURS} h = full daily wage`}
                      style={{ width: 62 }}
                    />
                  ) : (
                    `${rowHours(w)} h`
                  )}
                </td>
                <td>{w.wage != null ? money(w.wage) : '—'}</td>
                {(['otNormalWage', 'otOddWage'] as const).map((field) => (
                  <td key={field}>{w.worker.category !== 'TECHNICIAN' || w[field] == null ? '—' : money(w[field]!)}</td>
                ))}
                <td>
                  {!locked && canEditPay ? (
                    <input
                      type="number"
                      min={0}
                      step="any"
                      defaultValue={w.otHours ?? ''}
                      key={`${w.id}-ot-${w.otHours}`}
                      onBlur={(e) => onUpdateWorkerExpense(w.id, { otHours: e.target.value })}
                      style={{ width: 65 }}
                    />
                  ) : (
                    w.otHours ?? 0
                  )}
                </td>
                <td>{amount != null ? money(amount) : '—'}</td>
                  </>
                )}
                {!locked && canEdit && (
                  <td>
                    <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {w.transferStatus === 'PENDING' && (
                      <>
                        <button className="btn btn-primary" type="button" onClick={() => onAnswerTransfer(w.id, 'accept')}>
                          Accept
                        </button>
                        <button className="btn btn-secondary" type="button" onClick={() => onAnswerTransfer(w.id, 'reject')}>
                          Reject
                        </button>
                      </>
                    )}
                    {dayEnd && w.transferStatus !== 'PENDING' && transferTargets.length > 0 && (
                      <SendWorkerButton
                        hoursHere={rowHours(w)}
                        hoursLeft={Math.max(0, Math.round((REGULAR_DAY_HOURS - (dayHoursByWorker.get(w.worker.id) ?? 0)) * 100) / 100)}
                        targets={transferTargets}
                        onSend={(toGroupId) => onSendWorker(w.id, toGroupId)}
                      />
                    )}
                    {dayEnd && (
                      <button className="icon-btn" title={w.onLeave ? 'Mark present' : 'Mark on leave'} onClick={() => onToggleLeave(w.id, !w.onLeave)}>
                        {w.onLeave ? '✓' : '⏸'}
                      </button>
                    )}
                    <button className="icon-btn" title="Remove" onClick={() => onRemoveWorker(w.id)}>
                      ×
                    </button>
                    </span>
                  </td>
                )}
              </tr>
            );
          })}
          {group.plannedDrivers.map((d, i) => (
            <tr key={`driver-${d.id}`}>
              <td>{startSlNo + group.workers.length + i}</td>
              <td>
                {d.name}
                <div className="meta" title="Named as labour in the Work Plan's Manpower Required — edit it there to change">
                  from Work Plan
                </div>
              </td>
              <td>{d.designation}</td>
              {dayEnd && (
                <>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {!locked && canEdit ? (
                      <input
                        type="number"
                        min={0}
                        max={REGULAR_DAY_HOURS}
                        step={0.5}
                        defaultValue={d.hours}
                        key={`${d.id}-h-${d.hours}`}
                        onBlur={(e) => {
                          if (e.target.value !== '' && Number(e.target.value) !== d.hours) onUpdateDriverDay(d.id, { hours: e.target.value });
                        }}
                        title={`Regular hours — ${REGULAR_DAY_HOURS} h = full daily wage`}
                        style={{ width: 62 }}
                      />
                    ) : (
                      `${d.hours} h`
                    )}
                  </td>
                  <td>{d.wage != null ? money(d.wage) : '—'}</td>
                  <td>{d.otNormalWage != null ? money(d.otNormalWage) : '—'}</td>
                  <td>{d.otOddWage != null ? money(d.otOddWage) : '—'}</td>
                  <td>
                    {!locked && canEdit ? (
                      <input
                        type="number"
                        min={0}
                        step="any"
                        defaultValue={d.otHours ?? ''}
                        key={`${d.id}-ot-${d.otHours}`}
                        onBlur={(e) => {
                          if (e.target.value !== String(d.otHours ?? '')) onUpdateDriverDay(d.id, { otHours: e.target.value });
                        }}
                        style={{ width: 65 }}
                      />
                    ) : (
                      d.otHours ?? 0
                    )}
                  </td>
                  <td>{(() => { const a = workerPay(driverPayInput(d)); return a != null ? money(a) : '—'; })()}</td>
                </>
              )}
              {!locked && canEdit && <td></td>}
            </tr>
          ))}
          {group.workers.length === 0 && group.plannedDrivers.length === 0 && (
            <tr>
              <td colSpan={8} style={{ color: 'var(--text-muted)' }}>
                No workers added yet.
              </td>
            </tr>
          )}
          {dayEnd && group.workers.length + group.plannedDrivers.length > 0 && (
            <tr style={{ fontWeight: 700 }}>
              <td colSpan={2}>Manpower Expense</td>
              <td>{group.workers.filter((w) => !w.onLeave && w.share > 0 && w.transferStatus !== 'PENDING').length + group.plannedDrivers.length} working</td>
              <td colSpan={5}></td>
              <td>
                {money(
                  group.workers
                    .filter((w) => !w.onLeave)
                    .reduce((sum, w) => sum + (workerExpenseAmount(w) ?? 0), 0) +
                    group.plannedDrivers.reduce((sum, d) => sum + (workerPay(driverPayInput(d)) ?? 0), 0)
                )}
              </td>
              {!locked && canEdit && <td></td>}
            </tr>
          )}
        </tbody>
      </table>
      </div>

      {!locked && canEdit && (
        <AddWorkerForm
          orgNodeId={group.orgNode.id}
          workerAssignments={workerAssignments}
          neededLabels={computeManpowerProgress(
            group.sourceEntry?.manpowerLines || [],
            group.workers,
            group.plannedDrivers.map((d) => d.name)
          )
            .filter((p) => p.outstanding > 0)
            .map((p) => p.label)}
          onAdd={onAddWorker}
        />
      )}

      {!group.dispatchedOnly && (
      <div style={{ marginTop: 14 }}>
        <div className="meta" style={{ marginBottom: 4 }}>
          {dayEnd
            ? 'Materials:'
            : 'Materials requested:'}
        </div>
        {group.tools.length === 0 && (locked || !canEdit) && <span className="meta">None added.</span>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {group.tools.map((t) => {
            const amount = toolCost(t);
            const status = requisitionStatus(t);
            const issued = issuedQuantity(t);
            return (
              <div
                key={t.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                  padding: '6px 10px',
                  background: 'var(--bg-page)',
                  borderRadius: 8,
                  opacity: dayEnd && status === 'RETURNED' ? 0.7 : 1,
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {itemLabel(t.tool)}
                  {!locked && canEdit && status === 'REQUESTED' ? (
                    <input
                      type="number"
                      min={1}
                      defaultValue={t.quantityRequested}
                      key={`${t.id}-${t.quantityRequested}`}
                      onBlur={(e) => {
                        const v = parseInt(e.target.value, 10);
                        if (v > 0 && v !== t.quantityRequested) onUpdateToolQuantity(t.id, v);
                      }}
                      title="Quantity requested from Store & Procurement"
                      style={{ width: 55 }}
                    />
                  ) : (
                    <span className="meta">requested {t.quantityRequested}</span>
                  )}
                  {dayEnd && (
                    <>
                      {status === 'REQUESTED' && (
                        <span className="tag tag-draft" title="Waiting for the Store & Procurement head to issue it">
                          Awaiting issue
                        </span>
                      )}
                      {status === 'ISSUED' && <span className="tag">Issued {issued}</span>}
                      {status === 'RETURNED' && (
                        <span className="tag tag-published">
                          Issued {issued} · Returned {t.quantityReturned} · Used {usedQuantity(t)}
                        </span>
                      )}
                      {!locked && canEdit ? (
                        <input
                          type="number"
                          min={0}
                          defaultValue={t.rate ?? ''}
                          key={`${t.id}-rate-${t.rate}`}
                          onBlur={(e) => onUpdateToolRate(t.id, e.target.value)}
                          title="Rate per unit used"
                          placeholder="Rate"
                          style={{ width: 70 }}
                        />
                      ) : (
                        t.rate != null && <span className="meta">@ {money(t.rate)}</span>
                      )}
                      {amount != null && status !== 'REQUESTED' && <span className="meta">= {money(amount)}</span>}
                    </>
                  )}
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  {!locked && canEdit && status === 'REQUESTED' && (
                    <button
                      type="button"
                      onClick={() => onRemoveTool(t.id)}
                      className="icon-btn"
                      title="Remove"
                    >
                      ×
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
        {!locked && canEdit && (
          <AddToolForm options={toolOptions} existingIds={group.tools.map((t) => t.tool.id)} onAdd={onAddTool} />
        )}
        {dayEnd && group.tools.length > 0 && (
          <div className="meta" style={{ marginTop: 6, fontWeight: 700 }}>
            Materials Expense Total: {money(group.tools.reduce((sum, t) => sum + (toolCost(t) ?? 0), 0))}
          </div>
        )}
      </div>
      )}
    </div>
  );
}

// The group's Driver & Vehicle — the driving/operating role. Mechanical owns
// the list and sets its own groups' driver directly; any other unit picks one
// to request it from Mechanical, and it only shows as the group's driver once
// Mechanical's head assigns it (Manpower Requisitions page).
function DriverField({
  group,
  drivers,
  isOwnerUnit,
  editable,
  onSet,
}: {
  group: Group;
  drivers: DriverRow[];
  isOwnerUnit: boolean;
  editable: boolean;
  onSet: (change: { addDriverVehicleId: string } | { removeDriverVehicleId: string }) => void;
}) {
  const assigned = group.driverVehicles;
  const assignedIds = new Set(assigned.map((d) => d.id));
  // Requested from Mechanical but not assigned yet.
  const pending = group.driverRequests.filter((r) => r.driverVehicleId && !assignedIds.has(r.driverVehicleId));
  const requestedIds = new Set(group.driverRequests.map((r) => r.driverVehicleId));
  const row = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' as const };
  const removeBtn = (id: string, title: string) => (
    <button type="button" className="icon-btn" title={title} onClick={() => onSet({ removeDriverVehicleId: id })}>
      ×
    </button>
  );

  if (!editable || group.dispatchedOnly) {
    return (
      <div className="meta">
        Driver &amp; Vehicle: {assigned.length > 0 ? assigned.map(driverVehicleLabel).join(', ') : '--NA--'}
        {pending.length > 0 && ` · requested from ${DRIVER_OWNER_UNIT_NAME}: ${pending.map((r) => r.manpowerLabel).join(', ')} (awaiting)`}
      </div>
    );
  }

  const options = drivers.filter((d) => !d.unavailable && !assignedIds.has(d.id) && !requestedIds.has(d.id));
  return (
    <div className="meta" style={row}>
      Driver &amp; Vehicle:
      {assigned.length === 0 && pending.length === 0 && '--NA--'}
      {assigned.map((d) => (
        <span key={d.id} style={row}>
          {driverVehicleLabel(d)}
          {isOwnerUnit ? removeBtn(d.id, 'Remove') : <span className="tag tag-published">Assigned by {DRIVER_OWNER_UNIT_NAME}</span>}
        </span>
      ))}
      {pending.map((r) => (
        <span key={r.id} style={row}>
          {r.manpowerLabel}
          <span className="tag tag-draft">Awaiting {DRIVER_OWNER_UNIT_NAME}</span>
          {removeBtn(r.driverVehicleId!, 'Cancel request')}
        </span>
      ))}
      {options.length > 0 && (
        <select value="" onChange={(e) => e.target.value && onSet({ addDriverVehicleId: e.target.value })} style={{ width: 'auto', maxWidth: 280 }}>
          <option value="">{isOwnerUnit ? '+ Add' : `+ Request from ${DRIVER_OWNER_UNIT_NAME}`}</option>
          {options.map((d) => (
            <option key={d.id} value={d.id}>
              {driverVehicleLabel(d)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function AddToolForm({
  options,
  existingIds,
  onAdd,
}: {
  options: ToolOption[];
  existingIds: string[];
  onAdd: (toolId: string, quantityRequested: number) => void;
}) {
  const [storeId, setStoreId] = useState('');
  const [toolId, setToolId] = useState('');
  const [qty, setQty] = useState('1');

  // A tool with a quantity cap is unavailable once every unit is checked out
  // (not yet marked returned) — tools with no quantity set stay unrestricted.
  const remaining = (o: ToolOption) => (o.quantity != null ? o.quantity - o.checkedOutCount : null);
  const available = options.filter((o) => !existingIds.includes(o.id) && remaining(o) !== 0);
  const selected = available.find((o) => o.id === toolId);
  const maxQty = selected ? remaining(selected) : null;

  // Pick which store you're drawing from first (Store & Procurement Section
  // has several real stores — Central, T&E, Product, Safety, Mechanical —
  // each with its own separate tools/equipment list), then the tool picker
  // only shows that store's own items — not one long list of everything.
  const stores = Array.from(new Map(available.filter((o) => o.orgNode).map((o) => [o.orgNode!.id, o.orgNode!])).values());
  stores.sort((a, b) => a.name.localeCompare(b.name));
  const availableForStore = storeId ? available.filter((o) => o.orgNode?.id === storeId) : [];

  return (
    <div className="bullet-input-row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
      <select
        value={storeId}
        onChange={(e) => {
          setStoreId(e.target.value);
          setToolId('');
          setQty('1');
        }}
        style={{ width: 180 }}
      >
        <option value="">— Select store/unit… —</option>
        {stores.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      {storeId && (
        <Combobox
          sections={[{ label: '', options: availableForStore }]}
          value={toolId}
          onSelect={(id) => {
            setToolId(id);
            setQty('1');
          }}
          getLabel={(o) => `${itemLabel(o)}${o.quantity != null ? ` (${remaining(o)} of ${o.quantity}${o.unit ? ' ' + o.unit : ''} available)` : ''}`}
          getSearchText={(o) => `${o.name} ${o.specification ?? ''}`}
          placeholder="Search or select a material…"
          emptyText="No material matches that search."
        />
      )}
      {selected && (
        <input
          type="number"
          min={1}
          max={maxQty ?? undefined}
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          title="Quantity to request"
          style={{ width: 60 }}
        />
      )}
      <button
        className="btn btn-secondary"
        type="button"
        disabled={!toolId || !qty || Number(qty) < 1 || (maxQty != null && Number(qty) > maxQty)}
        onClick={() => {
          onAdd(toolId, Number(qty) || 1);
          setToolId('');
          setQty('1');
        }}
      >
        Request
      </button>
      {options.length === 0 && (
        <span className="meta" style={{ padding: '9px 0' }}>
          No tools/equipment set up yet — add some under Master Data.
        </span>
      )}
      {options.length > 0 && stores.length === 0 && (
        <span className="meta" style={{ padding: '9px 0' }}>
          Every tool/equipment is either already in this group or fully checked out elsewhere.
        </span>
      )}
      {storeId && availableForStore.length === 0 && (
        <span className="meta" style={{ padding: '9px 0' }}>
          Nothing available from this store right now.
        </span>
      )}
    </div>
  );
}

function AddWorkerForm({
  orgNodeId,
  workerAssignments,
  neededLabels,
  onAdd,
}: {
  orgNodeId: string;
  // Every worker assigned to *any* group in this whole distribution today,
  // and exactly where — not just this group's own. A worker already carried
  // over here by duplicating yesterday's Work Plan (same worker, possibly a
  // now-stale site) still shows up in the search instead of silently
  // vanishing, so a head can actually see "he's at Lucas — Civil today" and
  // go sort it out there, rather than wonder why he's missing.
  workerAssignments: Map<string, { siteLocation: string; orgNodeName: string }>;
  neededLabels: string[];
  onAdd: (workerId: string) => void;
}) {
  const distDate = useContext(DistDateContext);
  const [options, setOptions] = useState<WorkerRow[]>([]);
  const [workerId, setWorkerId] = useState('');

  useEffect(() => {
    fetch(`/api/workers?orgNodeId=${orgNodeId}&activeOnly=1&date=${distDate}`)
      .then((r) => r.json())
      .then((d) => setOptions(Array.isArray(d) ? d : []));
  }, [orgNodeId, distDate]);

  // Long-leave workers aren't dispatchable at all — kept out of the picker
  // entirely, same as before. Already-assigned-elsewhere workers, unlike
  // before, stay in the list (see below) instead of being hidden.
  const pickable = options.filter((o) => !o.onLongLeave && !o.unavailable);
  const isAssignedElsewhere = (o: WorkerRow) => workerAssignments.has(o.id);
  const isReservedElsewhere = (o: WorkerRow) => !!o.reservedFor;
  const available = pickable.filter((o) => !isAssignedElsewhere(o) && !isReservedElsewhere(o));
  const assignedElsewhere = pickable.filter(isAssignedElsewhere);
  const reservedElsewhere = pickable.filter((o) => !isAssignedElsewhere(o) && isReservedElsewhere(o));
  const reservedHere = available.filter((o) => o.reservedHere);

  // A needed line is a designation, or a person's name (a driver listed as labour).
  const isNeeded = (o: WorkerRow) =>
    neededLabels.some((label) => [o.designation, o.name].some((v) => v.trim().toLowerCase() === label.trim().toLowerCase()));
  const neededWorkers = available.filter((o) => !o.reservedHere && isNeeded(o));
  const otherWorkers = available.filter((o) => !o.reservedHere && !isNeeded(o));

  const optionLabel = (o: WorkerRow) => {
    if (o.reservedFor && !isAssignedElsewhere(o)) return `${o.name} — ${o.designation} (reserved for ${o.reservedFor})`;
    if (!isAssignedElsewhere(o)) return `${o.name} — ${o.designation}`;
    const at = workerAssignments.get(o.id)!;
    return `${o.name} — ${o.designation} (already at "${at.siteLocation}" — ${at.orgNodeName})`;
  };
  const searchText = (o: WorkerRow) => `${o.name} ${o.designation}`;

  const sections = [
    { label: 'Reserved for this unit today', options: reservedHere },
    { label: 'Needed for this group', options: neededWorkers },
    { label: neededWorkers.length > 0 ? 'Other workers' : 'All workers', options: otherWorkers },
    { label: 'Already assigned elsewhere today', options: assignedElsewhere },
    { label: 'Reserved by another unit today', options: reservedElsewhere },
  ].filter((s) => s.options.length > 0);

  const selected = pickable.find((o) => o.id === workerId);
  const selectedAt = selected ? workerAssignments.get(selected.id) : undefined;

  return (
    <div className="bullet-input-row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
      <Combobox
        sections={sections}
        value={workerId}
        onSelect={setWorkerId}
        getLabel={optionLabel}
        getSearchText={searchText}
        placeholder="Search or select a worker…"
        emptyText="No worker matches that search."
      />
      <button
        className="btn btn-primary"
        type="button"
        disabled={!workerId || !!selectedAt || !!selected?.reservedFor}
        title={selectedAt ? `Already assigned to "${selectedAt.siteLocation}" (${selectedAt.orgNodeName}) — remove them there first.` : undefined}
        onClick={() => {
          onAdd(workerId);
          setWorkerId('');
        }}
      >
        Add worker
      </button>
      {!selectedAt && selected?.reservedFor && (
        <span className="meta" style={{ color: '#b03434', padding: '9px 0' }}>
          Reserved for {selected.reservedFor} today.
        </span>
      )}
      {selectedAt && (
        <span className="meta" style={{ color: '#b03434', padding: '9px 0' }}>
          Already assigned to "{selectedAt.siteLocation}" ({selectedAt.orgNodeName}) today — remove them there first.
        </span>
      )}
      {options.length === 0 && (
        <span className="meta" style={{ padding: '9px 0' }}>
          No workers set up for this unit yet — add some under Master Data.
        </span>
      )}
    </div>
  );
}

function AddGroupForm({
  entries,
  drivers,
  driverOwnerNodeId,
  onAdd,
}: {
  entries: PlanEntry[];
  drivers: DriverRow[];
  driverOwnerNodeId: string | null;
  onAdd: (v: any) => void;
}) {
  const [entryId, setEntryId] = useState('');
  const [driverVehicleIds, setDriverVehicleIds] = useState<string[]>([]);
  const [outOfArea, setOutOfArea] = useState(false);

  useEffect(() => {
    if (entryId && !entries.find((e) => e.id === entryId)) setEntryId('');
  }, [entries, entryId]);

  const selected = entries.find((e) => e.id === entryId) || null;

  return (
    <div className="card">
      <h3>Add a group from my Agenda 2 entries</h3>
      {entries.length === 0 ? (
        <p className="locked-note">
          No Agenda 2 entries available to pull from yet — go to the paired Work Plan and fill in your
          unit/section's Agenda 2 row first, then come back here to dispatch workers for it.
        </p>
      ) : (
        <>
          <div className="field">
            <label>Work Plan Agenda 2 Entry</label>
            <select value={entryId} onChange={(e) => setEntryId(e.target.value)}>
              <option value="">— Select an entry —</option>
              {entries.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.topic ? `${e.topic} — ` : ''}{e.orgNode?.name}
                </option>
              ))}
            </select>
          </div>

          {selected && (
            <div className="node-block" style={{ background: 'var(--bg-page)' }}>
              <div className="meta">Site Location (from Work Plan)</div>
              <strong>{selected.topic || <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>(blank)</span>}</strong>
              {selected.discussionPoints.length > 0 && (
                <>
                  <div className="meta" style={{ marginTop: 8 }}>
                    Remarks (from Work Plan Discussion)
                  </div>
                  <ul>
                    {selected.discussionPoints.map((d, i) => (
                      <li key={i}>{d}</li>
                    ))}
                  </ul>
                </>
              )}
              {selected.manpowerLines.length > 0 && (
                <>
                  <div className="meta" style={{ marginTop: 8 }}>
                    Manpower Required
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {selected.manpowerLines.map((m, i) => (
                      <span key={i} className="tag tag-draft">
                        {m}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          <div className="field">
            <label>Driver Name &amp; Vehicle</label>
            {driverVehicleIds.map((id) => {
              const d = drivers.find((x) => x.id === id);
              return (
                <div key={id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  {d ? driverVehicleLabel(d) : id}
                  <button type="button" className="icon-btn" title="Remove" onClick={() => setDriverVehicleIds((ids) => ids.filter((x) => x !== id))}>
                    ×
                  </button>
                </div>
              );
            })}
            <select
              value=""
              onChange={(e) => e.target.value && setDriverVehicleIds((ids) => [...ids, e.target.value])}
              disabled={!selected}
            >
              <option value="">{driverVehicleIds.length > 0 ? '+ Add another' : '--NA--'}</option>
              {drivers.filter((d) => !d.unavailable && !driverVehicleIds.includes(d.id)).map((d) => (
                <option key={d.id} value={d.id}>
                  {driverVehicleLabel(d)}
                </option>
              ))}
            </select>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, margin: '4px 0 10px' }}>
            <input type="checkbox" checked={outOfArea} onChange={(e) => setOutOfArea(e.target.checked)} />
            Out of area (workers provided meals/lodging)
          </label>

          <button
            className="btn btn-primary"
            type="button"
            disabled={!entryId}
            onClick={() => {
              onAdd({ sourceEntryId: entryId, driverVehicleIds, outOfArea });
              setEntryId('');
              setDriverVehicleIds([]);
              setOutOfArea(false);
            }}
          >
            Add group
          </button>
        </>
      )}
    </div>
  );
}
