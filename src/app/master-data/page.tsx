'use client';

import { createContext, useContext, useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { DateField, MonthField } from '@/components/DateField';
import EmployeeSheetSync from '@/components/EmployeeSheetSync';
import { SHEET_SITE } from '@/lib/employeeSheet';
import { createPortal } from 'react-dom';
import { useSession } from 'next-auth/react';
import { useAccess } from '@/lib/useAccess';
import { ojtRatePer5h } from '@/lib/otWages';
import PersonModal, { type FieldDef } from '@/components/PersonModal';
import { EMPLOYMENT_TYPES } from '@/lib/personProfileFields';

type ManpowerCategory = 'TECHNICIAN' | 'MSW' | 'OJT' | 'FOREIGN' | 'ASSISTANT';
type ManpowerRow = { id: string; label: string; orgNodes: { id: string; name: string }[]; active: boolean };
type FlatOrgNode = { id: string; name: string; type: string; depth: number };
type ProjectRow = { id: string; name: string; active: boolean };
type TopicRow = { id: string; name: string; projectId: string; active: boolean };
type WorkerRow = {
  id: string;
  name: string;
  nationality: string;
  designation: string;
  category: ManpowerCategory | null;
  dietPreference: 'VEG' | 'NON_VEG' | null;
  onLongLeave: boolean; // on long leave today (flag or date range)
  onLongLeaveSet?: boolean; // the "until further notice" flag itself
  longLeaveFrom?: string | null;
  longLeaveTo?: string | null;
  dailyWage: number | null;
  otNormalWage: number | null;
  otOddWage: number | null;
  accountNumber?: string | null;
  cidNumber?: string | null;
  tpn?: string | null;
  eid?: string | null;
  phone?: string | null;
  inWorkPlanAttendees?: boolean;
  active: boolean;
  [key: string]: any;
};
type DriverRow = {
  id: string;
  driverName: string;
  eid?: string | null;
  vehicle: string | null;
  vehicleNumberPlate: string | null;
  rate: number | null;
  dailyWage: number | null;
  otNormalWage?: number | null;
  otOddWage?: number | null;
  accountNumber?: string | null;
  cidNumber?: string | null;
  tpn?: string | null;
  active: boolean;
};

// Muster Roll payment details — Account #, CID Number, TPN.
const PAY_FIELDS = [
  { key: 'accountNumber', label: 'Account #', width: 110 },
  { key: 'cidNumber', label: 'CID Number', width: 115 },
  { key: 'tpn', label: 'TPN', width: 90 },
] as const;

type ToolRow = {
  id: string;
  code: string | null;
  minStock: number | null;
  name: string;
  specification: string | null;
  remark: string | null;
  rate: number | null;
  quantity: number | null;
  unit: string | null;
  orgNodeId: string | null;
  active: boolean;
};

const TABS = [
  { key: 'manpower', label: 'Manpower Types', adminOnly: false },
  { key: 'management', label: 'Management', adminOnly: true },
  { key: 'workers', label: 'Workers', adminOnly: false },
  { key: 'drivers', label: 'Drivers & Vehicles', adminOnly: false },
  { key: 'tools', label: 'Store & Procurement', adminOnly: false },
  { key: 'projects', label: 'Projects & Topics', adminOnly: false },
  { key: 'sod', label: 'SOD Rotation', adminOnly: true },
  { key: 'sheet', label: 'Employee Sheet', adminOnly: true },
  { key: 'joining', label: 'Joining Dates', adminOnly: true },
] as const;
type TabKey = (typeof TABS)[number]['key'];

function flattenOrgTree(nodes: any[], depth = 0): FlatOrgNode[] {
  return nodes.flatMap((n) => [
    { id: n.id, name: n.name, type: n.type, depth },
    ...flattenOrgTree(n.children || [], depth + 1),
  ]);
}

// Same name-lookup pattern already used for isStoreProcurementHead etc.
// (see src/lib/org.ts) — finds the real "Store & Procurement Section" node
// in the org tree and returns its direct children (Central/T&E/Product/
// Safety/Mechanical Store) as the units Tools & Equipment is organized
// under. Not hardcoded by name/count, so it stays correct if a store is
// ever renamed, added, or removed under Org Chart & Heads.
function findNodeByName(nodes: any[], name: string): any | null {
  for (const n of nodes) {
    if (n.name === name) return n;
    const found = findNodeByName(n.children || [], name);
    if (found) return found;
  }
  return null;
}

export default function MasterDataPage() {
  const { data: session } = useSession();
  const { has } = useAccess();
  const role = (session?.user as any)?.role;
  const isAdminOrDirector = role === 'ADMIN' || role === 'DIRECTOR';

  const [tab, setTab] = useState<TabKey>('manpower');

  const [manpower, setManpower] = useState<ManpowerRow[]>([]);
  const [workers, setWorkers] = useState<WorkerRow[]>([]);
  const [drivers, setDrivers] = useState<DriverRow[]>([]);
  const [tools, setTools] = useState<ToolRow[]>([]);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [flatNodes, setFlatNodes] = useState<FlatOrgNode[]>([]);
  const [orgTree, setOrgTree] = useState<any[]>([]);
  const [canManageProjTopics, setCanManageProjTopics] = useState(isAdminOrDirector && role === 'ADMIN');
  const [error, setError] = useState('');

  const loadAll = useCallback(async () => {
    const [m, w, d, t, p, tree] = await Promise.all([
      fetch('/api/manpower-types').then((r) => r.json()),
      fetch('/api/workers').then((r) => r.json()),
      fetch('/api/drivers').then((r) => r.json()),
      fetch('/api/tools-equipment').then((r) => r.json()),
      fetch('/api/projects').then((r) => r.json()),
      fetch('/api/org').then((r) => r.json()),
    ]);
    setManpower(Array.isArray(m) ? m : []);
    setWorkers(Array.isArray(w) ? w : []);
    setDrivers(Array.isArray(d) ? d : []);
    setTools(Array.isArray(t) ? t : []);
    setProjects(Array.isArray(p) ? p : []);
    const treeArr = Array.isArray(tree) ? tree : [];
    setFlatNodes(flattenOrgTree(treeArr));
    setOrgTree(treeArr);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Projects & Topics is a narrower grant than the rest of Master Data —
  // Admin only (Director excluded, deliberate) plus the 3 named division
  // heads. Same client-side check pattern as isProcurementHead/
  // isMechanicalHead in AppShell.tsx.
  useEffect(() => {
    if (!session?.user) return;
    if (role === 'ADMIN') {
      setCanManageProjTopics(true);
      return;
    }
    fetch('/api/org/my-nodes')
      .then((r) => r.json())
      .then((d) => {
        const names = [
          'Project Coordinator (Documentation & Reporting)',
          'Project Engineer (Project Execution)',
          'HR & Admin Head (Support & Administrative)',
        ];
        const nodes = Array.isArray(d) ? d : [];
        setCanManageProjTopics(nodes.some((n: any) => names.includes(n.name)));
      });
  }, [session?.user, role]);

  // Store & Procurement is an even narrower grant than Projects & Topics —
  // no Admin/Director bypass at all, only the real Store & Procurement
  // Section head. Uses a dedicated endpoint (not /api/org/my-nodes, which
  // still carries the usual Admin/Director "every node" bypass and would
  // incorrectly grant this to both).
  const [canManageStoreProcurement, setCanManageStoreProcurement] = useState(false);
  useEffect(() => {
    if (!session?.user) return;
    fetch('/api/org/am-i-store-procurement-head')
      .then((r) => r.json())
      .then((d) => setCanManageStoreProcurement(!!d?.allowed));
  }, [session?.user]);

  const [isMechanicalHead, setIsMechanicalHead] = useState(false);
  useEffect(() => {
    if (!session?.user) return;
    fetch('/api/org/am-i-mechanical-head')
      .then((r) => r.json())
      .then((d) => setIsMechanicalHead(!!d?.allowed));
  }, [session?.user]);

  const canAddAnything = has('masterWorkers', isAdminOrDirector);
  const canManageDrivers = has('masterDrivers', isAdminOrDirector || isMechanicalHead);

  // A real (non-Admin/Director) Store & Procurement head only needs their
  // own area of Master Data — confirmed decision, narrower than "everyone
  // can view every list read-only": they shouldn't even see Manpower
  // Types/Workers/Drivers & Vehicles, only Store & Procurement. Admin/
  // Director are unaffected (they simply don't see Store & Procurement at
  // all, per canManageStoreProcurement's own no-bypass rule).
  // Same for the Mechanical unit head, who only gets Drivers & Vehicles.
  const isLimitedHead = (canManageStoreProcurement || isMechanicalHead) && !isAdminOrDirector;
  const limitedTabs: TabKey[] = [...(canManageStoreProcurement ? (['tools'] as const) : []), ...(isMechanicalHead ? (['drivers'] as const) : [])];

  useEffect(() => {
    if (isLimitedHead) setTab(limitedTabs[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLimitedHead, canManageStoreProcurement, isMechanicalHead]);

  const storeUnits = useMemo(() => {
    const section = findNodeByName(orgTree, 'Store & Procurement Section');
    return ((section?.children || []) as any[])
      .slice()
      .sort((a, b) => a.order - b.order)
      .map((n) => ({ id: n.id, name: n.name }));
  }, [orgTree]);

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
    await loadAll();
    return res.json();
  }

  return (
    <div>
      <h1>Master Data</h1>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        {TABS.filter((t) => {
          if (isLimitedHead) return limitedTabs.includes(t.key);
          if (t.key === 'projects') return has('masterProjects', canManageProjTopics);
          if (t.key === 'tools') return canManageStoreProcurement;
          if (t.key === 'sheet') return (session?.user as any)?.site === SHEET_SITE && has('employeeSync', isAdminOrDirector);
          if (t.key === 'sod') return has('orgEdit', isAdminOrDirector);
          if (t.key === 'joining') return has('joiningDates', isAdminOrDirector) || has('leaveViewAll', isAdminOrDirector);
          return !t.adminOnly || isAdminOrDirector;
        }).map((t) => (
          <button
            key={t.key}
            className={`btn ${tab === t.key ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setTab(t.key)}
            type="button"
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="card" style={{ borderColor: '#b03434', color: '#b03434' }}>
          {error}
        </div>
      )}


      {tab === 'manpower' && <ManpowerTab rows={manpower} workers={workers} flatNodes={flatNodes} canAdd={canAddAnything} api={api} />}
      {tab === 'management' && isAdminOrDirector && <ManagementTab />}
      {tab === 'workers' && <WorkerTab rows={workers} canAdd={canAddAnything} api={api} reload={loadAll} />}
      {tab === 'drivers' && <DriverTab rows={drivers} canAdd={canManageDrivers} api={api} />}
      {tab === 'tools' && <ToolTab rows={tools} storeUnits={storeUnits} canAdd={canManageStoreProcurement} api={api} />}
      {tab === 'projects' && <ProjectsTopicsTab projects={projects} canAdd={has('masterProjects', canManageProjTopics)} api={api} />}
      {tab === 'sod' && isAdminOrDirector && <SodTab />}
      {tab === 'joining' && <JoiningDatesTab />}
      {tab === 'sheet' && isAdminOrDirector && <EmployeeSheetSync />}
    </div>
  );
}

function EditableText({
  value,
  placeholder,
  width,
  onCommit,
}: {
  value: string;
  placeholder?: string;
  width?: number;
  onCommit: (v: string) => void;
}) {
  return (
    <input
      defaultValue={value}
      placeholder={placeholder}
      style={{ width: width ?? 130 }}
      onBlur={(e) => {
        if (e.target.value !== value) onCommit(e.target.value);
      }}
    />
  );
}

function EditableNumber({
  value,
  placeholder,
  width,
  onCommit,
}: {
  value: number | null;
  placeholder?: string;
  width?: number;
  onCommit: (v: number | null) => void;
}) {
  return (
    <input
      type="number"
      defaultValue={value ?? ''}
      placeholder={placeholder ?? '—'}
      style={{ width: width ?? 90 }}
      onBlur={(e) => {
        const v = e.target.value === '' ? null : Number(e.target.value);
        if (v !== value) onCommit(v);
      }}
    />
  );
}

function DesignationCell({
  workerId,
  designation,
  api,
}: {
  workerId: string;
  designation: string;
  api: (url: string, method: string, body?: any) => Promise<any>;
}) {
  const [options, setOptions] = useState<{ id: string; label: string }[]>([]);

  useEffect(() => {
    fetch('/api/manpower-types?activeOnly=1')
      .then((r) => r.json())
      .then((d) => setOptions(Array.isArray(d) ? d : []));
  }, []);

  const hasCurrentOption = options.some((o) => o.label === designation);

  return (
    <select
      value={designation}
      onChange={(e) => api(`/api/workers/${workerId}`, 'PATCH', { designation: e.target.value })}
      title={designation}
      style={{ width: 150 }}
    >
      {!hasCurrentOption && <option value={designation}>{designation}</option>}
      {options.map((o) => (
        <option key={o.id} value={o.label}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

// Rows are read-only until their Edit button is pressed, so a stray click
// or keystroke can't change master data. EditableRow disables every field in
// the row (inputs, selects, the scope picker) while it is locked; fields still
// save on blur exactly as before once the row is being edited.
const RowEditContext = createContext<{ editing: boolean; toggle: () => void } | null>(null);

function EditableRow({ children, className, ...rest }: React.HTMLAttributes<HTMLTableRowElement>) {
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    ref.current
      ?.querySelectorAll<HTMLInputElement>('input, select, textarea, button[data-editable]')
      .forEach((el) => {
        el.disabled = !editing;
      });
  });
  return (
    <RowEditContext.Provider value={{ editing, toggle: () => setEditing((e) => !e) }}>
      <tr ref={ref} {...rest} className={`${className ?? ''} ${editing ? 'row-editing' : 'row-locked'}`}>
        {children}
      </tr>
    </RowEditContext.Provider>
  );
}

const fmtLeaveDay = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));

// Long leave: No / Yes (until further notice) / For a period (From – To).
// A period applies on its own — the worker shows as on leave only between
// those dates, with no need to switch it on and off.
function LongLeaveCell({ row, api }: { row: WorkerRow; api: (url: string, method: string, body?: any) => Promise<any> }) {
  const rowEdit = useContext(RowEditContext);
  const stored: 'no' | 'yes' | 'period' = row.longLeaveFrom ? 'period' : row.onLongLeaveSet ?? row.onLongLeave ? 'yes' : 'no';
  const [mode, setMode] = useState(stored);
  useEffect(() => setMode(stored), [stored]);
  const from = row.longLeaveFrom?.slice(0, 10) ?? '';
  const to = row.longLeaveTo?.slice(0, 10) ?? '';
  const url = `/api/workers/${row.id}`;
  const today = new Date().toISOString().slice(0, 10);

  if (!rowEdit?.editing) {
    if (stored === 'no') return <span className="meta">No</span>;
    if (stored === 'yes') return <span>Yes</span>;
    const state = from > today ? 'upcoming' : to && to < today ? 'ended' : 'on leave';
    return (
      <span style={{ whiteSpace: 'nowrap' }}>
        {fmtLeaveDay(from)} – {to ? fmtLeaveDay(to) : 'no end date'}
        <span className="meta" style={{ display: 'block' }}>
          {state}
        </span>
      </span>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 150 }}>
      <select
        value={mode}
        onChange={(e) => {
          const m = e.target.value as typeof mode;
          setMode(m);
          if (m === 'no') api(url, 'PATCH', { onLongLeave: false, longLeaveFrom: null, longLeaveTo: null });
          if (m === 'yes') api(url, 'PATCH', { onLongLeave: true, longLeaveFrom: null, longLeaveTo: null });
        }}
      >
        <option value="no">No</option>
        <option value="yes">Yes (until further notice)</option>
        <option value="period">For a period…</option>
      </select>
      {mode === 'period' && (
        <>
          <label className="meta" style={{ margin: 0 }}>
            From
            <DateField value={from} onChange={(v) => v && api(url, 'PATCH', { onLongLeave: false, longLeaveFrom: v })} />
          </label>
          <label className="meta" style={{ margin: 0 }}>
            To (blank = no end date)
            <DateField
              value={to}
              min={from || undefined}
              disabled={!from}
              clearable
              placeholder="No end date"
              onChange={(v) => api(url, 'PATCH', { longLeaveTo: v || null })}
            />
          </label>
        </>
      )}
    </div>
  );
}

function RowActions({ id, active, onToggle, onDelete }: { id: string; active: boolean; onToggle: () => void; onDelete: () => void }) {
  const rowEdit = useContext(RowEditContext);
  return (
    <span style={{ display: 'flex', gap: 6 }}>
      {rowEdit && (
        <button
          className={`icon-btn ${rowEdit.editing ? 'icon-btn-done' : 'icon-btn-edit'}`}
          type="button"
          title={rowEdit.editing ? 'Done editing' : 'Edit'}
          onClick={(e) => {
            // Let the field being edited save (blur) before the row locks.
            (document.activeElement as HTMLElement | null)?.blur();
            rowEdit.toggle();
            e.stopPropagation();
          }}
        >
          {rowEdit.editing ? '✓' : '✎'}
        </button>
      )}
      <button className="icon-btn" type="button" title={active ? 'Deactivate' : 'Activate'} onClick={onToggle}>
        {active ? '⏸' : '▶'}
      </button>
      <button className="icon-btn" type="button" title="Delete" onClick={onDelete}>
        ×
      </button>
    </span>
  );
}

// A checkbox-dropdown for picking zero or more org nodes (division/section/
// unit) — used for Manpower Type Scope, which can now belong to more than
// one node at once (empty selection = shared company-wide). The Scope
// column lives inside a horizontally-scrolling table (.table-scroll,
// overflow-x: auto) — an ordinary absolutely-positioned popover would get
// clipped by that ancestor's overflow box, so the open dropdown is rendered
// through a portal into document.body and positioned with `fixed` from the
// trigger button's own bounding rect, escaping the clip entirely.
function MultiNodeSelect({
  flatNodes,
  value,
  onChange,
}: {
  flatNodes: FlatOrgNode[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, width: 240 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  function toggleOpen() {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setCoords({ top: r.bottom + 4, left: r.left, width: Math.max(r.width, 260) });
    }
    setOpen((o) => !o);
  }

  const selectedSet = new Set(value);
  const summary =
    value.length === 0
      ? '— Shared company-wide —'
      : flatNodes
          .filter((n) => selectedSet.has(n.id))
          .map((n) => n.name)
          .join(', ');

  return (
    <div style={{ minWidth: 240, maxWidth: 380 }}>
      <button
        ref={btnRef}
        type="button"
        data-editable
        className="btn btn-secondary"
        style={{
          width: '100%',
          height: 'auto',
          minHeight: 40,
          justifyContent: 'flex-start',
          textAlign: 'left',
          whiteSpace: 'normal',
          lineHeight: 1.35,
          padding: '8px 12px',
        }}
        title={summary}
        onClick={toggleOpen}
      >
        {summary}
      </button>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: coords.width,
              zIndex: 1000,
              background: 'var(--bg-card)',
              border: '1px solid var(--border)',
              borderRadius: 8,
              maxHeight: 280,
              overflowY: 'auto',
              boxShadow: '0 6px 16px rgba(0,0,0,0.25)',
            }}
          >
            {flatNodes.map((n) => (
              <label
                key={n.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 12px',
                  paddingLeft: 12 + n.depth * 14,
                  fontSize: 13.5,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={selectedSet.has(n.id)}
                  onChange={(e) => {
                    if (e.target.checked) onChange([...value, n.id]);
                    else onChange(value.filter((id) => id !== n.id));
                  }}
                />
                {n.name}
              </label>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}

function ManpowerTab({
  rows,
  workers,
  flatNodes,
  canAdd,
  api,
}: {
  rows: ManpowerRow[];
  workers: WorkerRow[];
  flatNodes: FlatOrgNode[];
  canAdd: boolean;
  api: (url: string, method: string, body?: any) => Promise<any>;
}) {
  const [label, setLabel] = useState('');
  const [orgNodeIds, setOrgNodeIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');

  const workerCount = (l: string) =>
    workers.filter((w) => w.active && w.designation.trim().toLowerCase() === l.trim().toLowerCase()).length;

  const q = search.trim().toLowerCase();
  const filteredRows = q ? rows.filter((r) => r.label.toLowerCase().includes(q)) : rows;

  return (
    <div className="card">
      {canAdd && (
        <div className="bullet-input-row" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
          <input placeholder='e.g. "Welder", "MSW (Carpenter)"' value={label} onChange={(e) => setLabel(e.target.value)} />
          <MultiNodeSelect flatNodes={flatNodes} value={orgNodeIds} onChange={setOrgNodeIds} />
          <button
            className="btn btn-primary"
            type="button"
            onClick={async () => {
              if (!label.trim()) return;
              const r = await api('/api/manpower-types', 'POST', { label: label.trim(), orgNodeIds });
              if (r) {
                setLabel('');
                setOrgNodeIds([]);
              }
            }}
          >
            Add
          </button>
        </div>
      )}
      <div className="field" style={{ maxWidth: 280, marginBottom: 10 }}>
        <label>Search</label>
        <input type="text" placeholder="Search by manpower type…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="table-scroll">
      <table className="plan-table">
        <thead>
          <tr>
            <th>Sl. No.</th>
            <th>Manpower Type</th>
            <th>Scope</th>
            <th>Workers</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {filteredRows.map((r, i) => (
            <EditableRow key={r.id} style={{ opacity: r.active ? 1 : 0.5 }}>
              <td>{i + 1}</td>
              <td>
                <EditableText
                  value={r.label}
                  width={200}
                  onCommit={(v) => v.trim() && api(`/api/manpower-types/${r.id}`, 'PATCH', { label: v.trim() })}
                />
              </td>
              <td>
                {canAdd ? (
                  <MultiNodeSelect
                    flatNodes={flatNodes}
                    value={r.orgNodes.map((n) => n.id)}
                    onChange={(ids) => api(`/api/manpower-types/${r.id}`, 'PATCH', { orgNodeIds: ids })}
                  />
                ) : (
                  <span className="meta">
                    {r.orgNodes.length > 0 ? r.orgNodes.map((n) => n.name).join(', ') : 'Shared company-wide'}
                  </span>
                )}
              </td>
              <td className="meta">{workerCount(r.label)}</td>
              <td>
                <RowActions
                  id={r.id}
                  active={r.active}
                  onToggle={() => api(`/api/manpower-types/${r.id}`, 'PATCH', { active: !r.active })}
                  onDelete={() => api(`/api/manpower-types/${r.id}`, 'DELETE')}
                />
              </td>
            </EditableRow>
          ))}
          {filteredRows.length === 0 && (
            <tr>
              <td colSpan={5} style={{ color: 'var(--text-muted)' }}>
                {rows.length === 0 ? 'None yet.' : 'No manpower types match your search.'}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      </div>

    </div>
  );
}

function ProjectsTopicsTab({
  projects,
  canAdd,
  api,
}: {
  projects: ProjectRow[];
  canAdd: boolean;
  api: (url: string, method: string, body?: any) => Promise<any>;
}) {
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [newProjectName, setNewProjectName] = useState('');
  const [topics, setTopics] = useState<TopicRow[]>([]);
  const [newTopicName, setNewTopicName] = useState('');

  useEffect(() => {
    if (!selectedProjectId && projects.length > 0) setSelectedProjectId(projects[0].id);
    if (selectedProjectId && !projects.some((p) => p.id === selectedProjectId)) setSelectedProjectId(projects[0]?.id || '');
  }, [projects]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadTopics = useCallback(() => {
    if (!selectedProjectId) {
      setTopics([]);
      return;
    }
    fetch(`/api/topics?projectId=${selectedProjectId}`)
      .then((r) => r.json())
      .then((d) => setTopics(Array.isArray(d) ? d : []));
  }, [selectedProjectId]);

  useEffect(() => {
    loadTopics();
  }, [loadTopics]);

  const selectedProject = projects.find((p) => p.id === selectedProjectId);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 20, alignItems: 'start' }}>
      <div className="card">
        <h3>Projects</h3>
        {canAdd && (
          <div className="bullet-input-row" style={{ marginBottom: 14 }}>
            <input placeholder='e.g. "VCSC-2"' value={newProjectName} onChange={(e) => setNewProjectName(e.target.value)} />
            <button
              className="btn btn-primary"
              type="button"
              onClick={async () => {
                if (!newProjectName.trim()) return;
                const r = await api('/api/projects', 'POST', { name: newProjectName.trim() });
                if (r) {
                  setNewProjectName('');
                  setSelectedProjectId(r.id);
                }
              }}
            >
              Add
            </button>
          </div>
        )}
        <div className="table-scroll">
          <table className="plan-table">
            <thead>
              <tr>
                <th>Project</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <EditableRow
                  key={p.id}
                  style={{
                    opacity: p.active ? 1 : 0.5,
                    background: p.id === selectedProjectId ? 'var(--bg-page)' : undefined,
                    cursor: 'pointer',
                  }}
                  onClick={() => setSelectedProjectId(p.id)}
                >
                  <td>
                    {canAdd ? (
                      <EditableText
                        value={p.name}
                        width={180}
                        onCommit={(v) => v.trim() && api(`/api/projects/${p.id}`, 'PATCH', { name: v.trim() })}
                      />
                    ) : (
                      p.name
                    )}
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {canAdd && (
                      <RowActions
                        id={p.id}
                        active={p.active}
                        onToggle={() => api(`/api/projects/${p.id}`, 'PATCH', { active: !p.active })}
                        onDelete={() => {
                          if (confirm(`Permanently delete "${p.name}" and all its Topics/Sections? This cannot be undone. Any real entries already using them will just lose that label, not get deleted.`)) {
                            api(`/api/projects/${p.id}`, 'DELETE');
                          }
                        }}
                      />
                    )}
                  </td>
                </EditableRow>
              ))}
              {projects.length === 0 && (
                <tr>
                  <td colSpan={2} style={{ color: 'var(--text-muted)' }}>
                    None yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h3>Topics / Sections{selectedProject ? ` — ${selectedProject.name}` : ''}</h3>
        {!selectedProjectId && <p className="locked-note">Add or select a Project first.</p>}
        {selectedProjectId && (
          <>
            {canAdd && (
              <div className="bullet-input-row" style={{ marginBottom: 14 }}>
                <input
                  placeholder='e.g. "New carpentry shed"'
                  value={newTopicName}
                  onChange={(e) => setNewTopicName(e.target.value)}
                />
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={async () => {
                    if (!newTopicName.trim()) return;
                    const r = await api('/api/topics', 'POST', { projectId: selectedProjectId, name: newTopicName.trim() });
                    if (r) {
                      setNewTopicName('');
                      loadTopics();
                    }
                  }}
                >
                  Add
                </button>
              </div>
            )}
            <div className="table-scroll">
              <table className="plan-table">
                <thead>
                  <tr>
                    <th>Sl. No.</th>
                    <th>Topic / Section</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {topics.map((t, i) => (
                    <EditableRow key={t.id} style={{ opacity: t.active ? 1 : 0.5 }}>
                      <td>{i + 1}</td>
                      <td>
                        {canAdd ? (
                          <EditableText
                            value={t.name}
                            width={240}
                            onCommit={(v) =>
                              v.trim() &&
                              api(`/api/topics/${t.id}`, 'PATCH', { name: v.trim() }).then(loadTopics)
                            }
                          />
                        ) : (
                          t.name
                        )}
                      </td>
                      <td>
                        {canAdd && (
                          <RowActions
                            id={t.id}
                            active={t.active}
                            onToggle={() => api(`/api/topics/${t.id}`, 'PATCH', { active: !t.active }).then(loadTopics)}
                            onDelete={() => {
                              if (confirm(`Permanently delete "${t.name}"? This cannot be undone. Any real entries already using it will just lose that label, not get deleted.`)) {
                                api(`/api/topics/${t.id}`, 'DELETE').then(loadTopics);
                              }
                            }}
                          />
                        )}
                      </td>
                    </EditableRow>
                  ))}
                  {topics.length === 0 && (
                    <tr>
                      <td colSpan={3} style={{ color: 'var(--text-muted)' }}>
                        None yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const CATEGORY_CHOICES = [
  { value: 'TECHNICIAN', label: 'Technician' },
  { value: 'MSW', label: 'MSW' },
  { value: 'OJT', label: 'OJT' },
  { value: 'FOREIGN', label: 'Foreign Worker' },
  { value: 'ASSISTANT', label: 'Assistant' },
];
const categoryLabel = (c: string | null) => CATEGORY_CHOICES.find((x) => x.value === c)?.label ?? '—';

/** Sends a JSON request; throws the server's error message so the popup can show it. */
async function sendJson(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Could not save.');
  return d;
}

function WorkerTab({
  rows,
  canAdd,
  api,
  reload,
}: {
  rows: WorkerRow[];
  canAdd: boolean;
  api: (url: string, method: string, body?: any) => Promise<any>;
  reload: () => Promise<void>;
}) {
  const [manpowerOptions, setManpowerOptions] = useState<{ id: string; label: string }[]>([]);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'' | ManpowerCategory | 'NONE'>('');
  // The details popup: a worker, 'new', or closed.
  const [open, setOpen] = useState<WorkerRow | 'new' | null>(null);

  useEffect(() => {
    fetch('/api/manpower-types?activeOnly=1')
      .then((r) => r.json())
      .then((d) => setManpowerOptions(Array.isArray(d) ? d : []));
  }, []);

  const natLabel = (r: WorkerRow) => (r.nationality === 'FOREIGN_WORKER' ? 'Foreign Worker' : 'National');
  const filteredRows = rows
    .filter((r) => {
      if (categoryFilter === 'NONE' && r.category !== null) return false;
      if (categoryFilter && categoryFilter !== 'NONE' && r.category !== categoryFilter) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return r.name.toLowerCase().includes(q) || (r.eid || '').toLowerCase().includes(q) || r.designation.toLowerCase().includes(q) || natLabel(r).toLowerCase().includes(q);
    })
    // Long-leave workers sink to the bottom of the list (stable otherwise).
    .sort((a, b) => Number(a.onLongLeave) - Number(b.onLongLeave));

  const fieldsFor = (v: Record<string, string | boolean>): FieldDef[] => {
    const cat = String(v.category || '');
    const designations = manpowerOptions.map((m) => ({ value: m.label, label: m.label }));
    return [
      { key: 'name', label: 'Full Name', required: true },
      { key: 'designation', label: 'Designation', required: true, choices: designations },
      { key: 'category', label: 'Employment Type (category)', choices: CATEGORY_CHOICES },
      { key: 'eid', label: 'EID', hint: cat && cat !== 'TECHNICIAN' ? 'Left blank, it is generated (e.g. MSW-CAR-001).' : undefined },
      { key: 'nationality', label: 'Nationality', choices: [{ value: 'NATIONAL', label: 'National' }, { value: 'FOREIGN_WORKER', label: 'Foreign Worker' }] },
      { key: 'dietPreference', label: 'Diet', choices: [{ value: 'VEG', label: 'Veg' }, { value: 'NON_VEG', label: 'Non-Veg' }] },
      { key: 'dailyWage', label: 'Daily Wage', type: 'number' },
      { key: 'otNormalWage', label: 'Normal OT / hr', type: 'number', hidden: cat !== 'TECHNICIAN', hint: 'OT hours 1 to 5' },
      { key: 'otOddWage', label: 'Odd OT / hr', type: 'number', hidden: cat !== 'TECHNICIAN', hint: 'OT hours after the first 5' },
      { key: 'otRatePer5h', label: 'OT rate for 5 hrs', type: 'number', hidden: cat !== 'OJT' },
      { key: 'accountNumber', label: 'Account #' },
      {
        key: 'inWorkPlanAttendees',
        label: 'In work plan attendees',
        type: 'checkbox',
        hidden: cat !== 'ASSISTANT' && cat !== 'OJT',
        hint: 'added to every new daily work plan',
      },
    ];
  };

  const current = open && open !== 'new' ? rows.find((r) => r.id === open.id) ?? open : null;
  const record = current ? { ...current, otRatePer5h: current.category === 'OJT' ? ojtRatePer5h(current.otNormalWage) : null, nationality: current.nationality } : null;

  return (
    <div className="card">
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
        <div className="field" style={{ maxWidth: 320, marginBottom: 0 }}>
          <label>Search</label>
          <input type="text" placeholder="Search by name, EID or designation…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="field" style={{ maxWidth: 220, marginBottom: 0 }}>
          <label>Category</label>
          <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value as any)}>
            <option value="">All categories</option>
            <option value="TECHNICIAN">Technicians only</option>
            <option value="MSW">MSW only</option>
            <option value="OJT">OJT only</option>
            <option value="FOREIGN">Foreign workers only</option>
            <option value="ASSISTANT">Assistants only</option>
            <option value="NONE">Uncategorized only</option>
          </select>
        </div>
        {canAdd && (
          <button className="btn btn-primary" type="button" style={{ marginLeft: 'auto' }} disabled={manpowerOptions.length === 0} onClick={() => setOpen('new')}>
            + Add worker
          </button>
        )}
      </div>
      {canAdd && manpowerOptions.length === 0 && <p className="meta">Add a Manpower Type first, to pick a designation.</p>}
      <p className="meta" style={{ marginTop: 0 }}>
        Click a name to see or edit all of that worker&apos;s details.
      </p>
      <div className="table-scroll">
        <table className="plan-table people-table">
          <thead>
            <tr>
              <th>Sl. No.</th>
              <th>EID</th>
              <th>Name</th>
              <th>Designation</th>
              <th>Category</th>
              <th>Mobile No.</th>
              <th>Daily Wage</th>
              <th>Long Leave</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.map((r, i) => (
              <tr key={r.id} style={{ opacity: r.active ? 1 : 0.5, color: r.onLongLeave ? '#b03434' : undefined }}>
                <td>{i + 1}</td>
                <td>{r.eid || '—'}</td>
                <td>
                  <button type="button" className="person-link" onClick={() => setOpen(r)}>
                    {r.name}
                  </button>
                  {r.inWorkPlanAttendees && <div className="meta">Work plan attendee</div>}
                </td>
                <td>{r.designation}</td>
                <td>{categoryLabel(r.category)}</td>
                <td>{r.phone || '—'}</td>
                <td>{r.dailyWage ?? '—'}</td>
                <td>
                  <LongLeaveCell row={r} api={api} />
                </td>
                <td>
                  {canAdd && (
                    <span style={{ display: 'flex', gap: 6 }}>
                      <button className="icon-btn" type="button" title={r.active ? 'Deactivate' : 'Activate'} onClick={() => api(`/api/workers/${r.id}`, 'PATCH', { active: !r.active })}>
                        {r.active ? '⏸' : '▶'}
                      </button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {filteredRows.length === 0 && (
              <tr>
                <td colSpan={9} style={{ color: 'var(--text-muted)' }}>
                  {search.trim() || categoryFilter ? 'No worker matches that search/filter.' : 'None yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {open && (
        <PersonModal
          key={open === 'new' ? 'new' : open.id}
          kind="WORKER"
          title={record ? record.name : 'Add worker'}
          subtitle={record ? [record.eid, record.designation, categoryLabel(record.category)].filter(Boolean).join(' · ') : undefined}
          record={record}
          mainFields={fieldsFor}
          canEdit={canAdd}
          onClose={() => setOpen(null)}
          extra={
            record ? (
              <div className="field" style={{ maxWidth: 320 }}>
                <label>Long leave</label>
                <RowEditContext.Provider value={{ editing: canAdd, toggle: () => {} }}>
                  <LongLeaveCell row={record} api={api} />
                </RowEditContext.Provider>
              </div>
            ) : null
          }
          footer={
            record && canAdd ? (
              <button
                type="button"
                className="btn btn-danger"
                onClick={async () => {
                  if (!confirm(`Delete ${record.name} from Master Data? Deactivate instead if they have worked on any roster.`)) return;
                  if (await api(`/api/workers/${record.id}`, 'DELETE')) setOpen(null);
                }}
              >
                Delete worker
              </button>
            ) : null
          }
          onSave={async (changed) => {
            const body: Record<string, unknown> = { ...changed };
            for (const k of ['dailyWage', 'otNormalWage', 'otOddWage', 'otRatePer5h']) if (k in body) body[k] = body[k] === null ? null : Number(body[k]);
            if (!record) {
              if (!body.nationality) body.nationality = 'NATIONAL';
              const d = await sendJson('/api/workers', 'POST', body);
              await reload();
              return d.id as string;
            }
            await sendJson(`/api/workers/${record.id}`, 'PATCH', body);
            await reload();
            return record.id;
          }}
        />
      )}
    </div>
  );
}

type ManagementRow = {
  id: string;
  name: string;
  eid: string | null;
  designation: string | null;
  employmentType: string | null;
  salaryPerDay: number | null;
  active: boolean;
  systemRole: string;
  hasLogin: boolean;
  photoAt: number | null;
  phone: string | null;
  [key: string]: any;
};

function ManagementTab() {
  const [rows, setRows] = useState<ManagementRow[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<ManagementRow | 'new' | null>(null);

  const load = useCallback(async () => {
    const d = await fetch('/api/management?all=1').then((r) => r.json());
    setRows(Array.isArray(d?.rows) ? d.rows : []);
    setCanEdit(!!d?.canEdit);
    setLoaded(true);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => !q || r.name.toLowerCase().includes(q) || (r.eid || '').toLowerCase().includes(q) || (r.designation || '').toLowerCase().includes(q));
  const current = open && open !== 'new' ? rows.find((r) => r.id === open.id) ?? open : null;

  const fields: FieldDef[] = [
    { key: 'name', label: 'Full Name', required: true },
    { key: 'designation', label: 'Designation', placeholder: 'e.g. CE, OA(Admin)' },
    { key: 'employmentType', label: 'Employment Type', options: EMPLOYMENT_TYPES },
    { key: 'eid', label: 'EID' },
    { key: 'salaryPerDay', label: 'Salary / Day', type: 'number' },
  ];

  return (
    <div className="card">
      <p className="meta" style={{ marginTop: 0 }}>
        Management staff are listed on the work plan attendees, the SOD rotation and daily attendance. A login made on the Users page is only for
        getting into the system; give someone here a login from the Users page.
      </p>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
        <div className="field" style={{ maxWidth: 320, marginBottom: 0 }}>
          <label>Search</label>
          <input type="text" placeholder="Search by name, EID or designation…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {canEdit && (
          <button className="btn btn-primary" type="button" style={{ marginLeft: 'auto' }} onClick={() => setOpen('new')}>
            + Add management staff
          </button>
        )}
      </div>
      <div className="table-scroll">
        <table className="plan-table people-table">
          <thead>
            <tr>
              <th>Sl. No.</th>
              <th>EID</th>
              <th>Name</th>
              <th>Designation</th>
              <th>Employment Type</th>
              <th>Mobile No.</th>
              <th>Login</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={r.id} style={{ opacity: r.active ? 1 : 0.5 }}>
                <td>{i + 1}</td>
                <td>{r.eid || '—'}</td>
                <td>
                  <button type="button" className="person-link" onClick={() => setOpen(r)}>
                    {r.name}
                  </button>
                </td>
                <td>{r.designation || '—'}</td>
                <td>{r.employmentType || '—'}</td>
                <td>{r.phone || '—'}</td>
                <td>{r.hasLogin ? <span className="tag tag-published">Has login</span> : <span className="meta">No login</span>}</td>
                <td>
                  {canEdit && (
                    <button
                      className="icon-btn"
                      type="button"
                      title={r.active ? 'Deactivate' : 'Activate'}
                      onClick={async () => {
                        await sendJson(`/api/management/${r.id}`, 'PATCH', { active: !r.active }).catch((e) => alert(e.message));
                        load();
                      }}
                    >
                      {r.active ? '⏸' : '▶'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {loaded && shown.length === 0 && (
              <tr>
                <td colSpan={8} style={{ color: 'var(--text-muted)' }}>
                  {q ? 'Nobody matches that search.' : 'No management staff yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {open && (
        <PersonModal
          key={open === 'new' ? 'new' : open.id}
          kind="USER"
          title={current ? current.name : 'Add management staff'}
          subtitle={current ? [current.eid, current.designation, current.hasLogin ? 'has a login' : 'no login'].filter(Boolean).join(' · ') : undefined}
          record={current}
          mainFields={fields}
          canEdit={canEdit}
          onClose={() => setOpen(null)}
          footer={
            current && canEdit ? (
              <button
                type="button"
                className="btn btn-danger"
                onClick={async () => {
                  if (!confirm(`Take ${current.name} off the Management list? They leave the attendees, SOD rotation and daily attendance.${current.hasLogin ? ' Their login stays.' : ''}`)) return;
                  try {
                    await sendJson(`/api/management/${current.id}`, 'DELETE');
                    setOpen(null);
                    load();
                  } catch (e) {
                    alert(e instanceof Error ? e.message : 'Could not remove.');
                  }
                }}
              >
                Remove from Management
              </button>
            ) : null
          }
          onSave={async (changed) => {
            const body: Record<string, unknown> = { ...changed };
            if ('salaryPerDay' in body) body.salaryPerDay = body.salaryPerDay === null ? null : Number(body.salaryPerDay);
            if (!current) {
              const d = await sendJson('/api/management', 'POST', body);
              await load();
              return d.id as string;
            }
            await sendJson(`/api/management/${current.id}`, 'PATCH', body);
            await load();
            return current.id;
          }}
        />
      )}
    </div>
  );
}

function DriverTab({
  rows,
  canAdd,
  api,
}: {
  rows: DriverRow[];
  canAdd: boolean;
  api: (url: string, method: string, body?: any) => Promise<any>;
}) {
  const [driverName, setDriverName] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [vehicleNumberPlate, setVehicleNumberPlate] = useState('');
  const [rate, setRate] = useState('');
  const [dailyWage, setDailyWage] = useState('');
  const [search, setSearch] = useState('');

  const q = search.trim().toLowerCase();
  const filteredRows = q
    ? rows.filter(
        (r) =>
          r.driverName.toLowerCase().includes(q) ||
          (r.eid || '').toLowerCase().includes(q) ||
          (r.vehicle || '').toLowerCase().includes(q) ||
          (r.vehicleNumberPlate || '').toLowerCase().includes(q)
      )
    : rows;

  return (
    <div className="card">
      {canAdd && (
        <div className="bullet-input-row" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
          <input placeholder="Driver name" value={driverName} onChange={(e) => setDriverName(e.target.value)} />
          <input placeholder="Vehicle (optional)" value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
          <input
            placeholder="Number plate (optional)"
            value={vehicleNumberPlate}
            onChange={(e) => setVehicleNumberPlate(e.target.value)}
          />
          <input type="number" min={0} placeholder="Rate (optional)" value={rate} onChange={(e) => setRate(e.target.value)} style={{ width: 100 }} />
          <input
            type="number"
            min={0}
            placeholder="Daily wage (optional)"
            value={dailyWage}
            onChange={(e) => setDailyWage(e.target.value)}
            style={{ width: 120 }}
          />
          <button
            className="btn btn-primary"
            type="button"
            onClick={async () => {
              if (!driverName.trim()) return;
              const r = await api('/api/drivers', 'POST', {
                driverName: driverName.trim(),
                vehicle: vehicle.trim(),
                vehicleNumberPlate: vehicleNumberPlate.trim(),
                rate: rate === '' ? null : Number(rate),
                dailyWage: dailyWage === '' ? null : Number(dailyWage),
              });
              if (r) {
                setDriverName('');
                setVehicle('');
                setVehicleNumberPlate('');
                setRate('');
                setDailyWage('');
              }
            }}
          >
            Add
          </button>
        </div>
      )}
      <div className="field" style={{ maxWidth: 280, marginBottom: 10 }}>
        <label>Search</label>
        <input
          type="text"
          placeholder="Search by driver, vehicle, or plate…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div className="table-scroll">
      <table className="plan-table">
        <thead>
          <tr>
            <th>Sl. No.</th>
            <th>EID</th>
            <th>Driver Name</th>
            <th>Vehicle</th>
            <th>Number Plate</th>
            <th title="Fixed hire rate — pre-fills onto Vehicle Engagement records">Rate</th>
            <th title="This driver/operator's own salary — always counted in the Daily Work Report's Drivers/Operators PIU row (and in a Work Distribution group's hours/OT when named as labour there)">Daily Wage</th>
            <th title="Per hour, for OT hours 1 to 5">Normal OT / hr</th>
            <th title="Per hour, for OT hours after the first 5">Odd OT / hr</th>
            {PAY_FIELDS.map((f) => (
              <th key={f.key}>{f.label}</th>
            ))}
            <th></th>
          </tr>
        </thead>
        <tbody>
          {filteredRows.map((r, i) => (
            <EditableRow key={r.id} style={{ opacity: r.active ? 1 : 0.5 }}>
              <td>{i + 1}</td>
              <td>
                <EditableText
                  value={r.eid || ''}
                  placeholder="—"
                  width={105}
                  onCommit={(v) => (v.trim() || null) !== (r.eid || null) && api(`/api/drivers/${r.id}`, 'PATCH', { eid: v.trim() || null })}
                />
              </td>
              <td>
                <EditableText
                  value={r.driverName}
                  width={140}
                  onCommit={(v) => v.trim() && api(`/api/drivers/${r.id}`, 'PATCH', { driverName: v.trim() })}
                />
              </td>
              <td>
                <EditableText
                  value={r.vehicle || ''}
                  placeholder="—"
                  width={130}
                  onCommit={(v) => api(`/api/drivers/${r.id}`, 'PATCH', { vehicle: v.trim() || null })}
                />
              </td>
              <td>
                <EditableText
                  value={r.vehicleNumberPlate || ''}
                  placeholder="—"
                  width={110}
                  onCommit={(v) => api(`/api/drivers/${r.id}`, 'PATCH', { vehicleNumberPlate: v.trim() || null })}
                />
              </td>
              <td>
                <EditableNumber value={r.rate} width={80} onCommit={(v) => api(`/api/drivers/${r.id}`, 'PATCH', { rate: v })} />
              </td>
              <td>
                <EditableNumber value={r.dailyWage} width={80} onCommit={(v) => api(`/api/drivers/${r.id}`, 'PATCH', { dailyWage: v })} />
              </td>
              {(['otNormalWage', 'otOddWage'] as const).map((field) => (
                <td key={field}>
                  <EditableNumber value={r[field] ?? null} width={80} onCommit={(v) => api(`/api/drivers/${r.id}`, 'PATCH', { [field]: v })} />
                </td>
              ))}
              {PAY_FIELDS.map((f) => (
                <td key={f.key}>
                  <EditableText
                    value={r[f.key] || ''}
                    placeholder="—"
                    width={f.width}
                    onCommit={(v) => (v.trim() || null) !== (r[f.key] || null) && api(`/api/drivers/${r.id}`, 'PATCH', { [f.key]: v.trim() || null })}
                  />
                </td>
              ))}
              <td>
                <RowActions
                  id={r.id}
                  active={r.active}
                  onToggle={() => api(`/api/drivers/${r.id}`, 'PATCH', { active: !r.active })}
                  onDelete={() => api(`/api/drivers/${r.id}`, 'DELETE')}
                />
              </td>
            </EditableRow>
          ))}
          {filteredRows.length === 0 && (
            <tr>
              <td colSpan={13} style={{ color: 'var(--text-muted)' }}>
                {rows.length === 0 ? 'None yet.' : 'No drivers/vehicles match your search.'}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      </div>

    </div>
  );
}

// Store & Procurement's own Tools & Equipment list, organized by which real
// store unit (Central/T&E/Product/Safety/Mechanical Store) the item belongs
// to — pick a unit first, then manage just that unit's own list, rather than
// one flat company-wide list with a per-row scope picker. Matches how the
// Work Distribution tool picker now works too (select the unit you're
// drawing from, then see just that unit's tools).
function ToolTab({
  rows,
  storeUnits,
  canAdd,
  api,
}: {
  rows: ToolRow[];
  storeUnits: { id: string; name: string }[];
  canAdd: boolean;
  api: (url: string, method: string, body?: any) => Promise<any>;
}) {
  const [selectedUnitId, setSelectedUnitId] = useState('');

  useEffect(() => {
    if (!selectedUnitId && storeUnits.length > 0) setSelectedUnitId(storeUnits[0].id);
  }, [storeUnits, selectedUnitId]);

  if (storeUnits.length === 0) {
    return (
      <div className="card">
        <p className="locked-note">
          No units found under "Store & Procurement Section" — add them under Org Chart &amp; Heads
          first (Central Store, T&amp;E Store, Product Store, Safety Store, Mechanical Store, or
          whichever real stores apply).
        </p>
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
        {storeUnits.map((u) => (
          <button
            key={u.id}
            className={`btn ${selectedUnitId === u.id ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setSelectedUnitId(u.id)}
            type="button"
          >
            {u.name}
          </button>
        ))}
      </div>
      {selectedUnitId && (
        <StoreUnitToolList
          key={selectedUnitId}
          unitId={selectedUnitId}
          unitName={storeUnits.find((u) => u.id === selectedUnitId)?.name || ''}
          rows={rows.filter((r) => r.orgNodeId === selectedUnitId)}
          canAdd={canAdd}
          api={api}
        />
      )}
    </div>
  );
}

function StoreUnitToolList({
  unitId,
  unitName,
  rows,
  canAdd,
  api,
}: {
  unitId: string;
  unitName: string;
  rows: ToolRow[];
  canAdd: boolean;
  api: (url: string, method: string, body?: any) => Promise<any>;
}) {
  const [name, setName] = useState('');
  const [specification, setSpecification] = useState('');
  const [rate, setRate] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState('');
  const [remark, setRemark] = useState('');
  const [minStock, setMinStock] = useState('');
  const [addMsg, setAddMsg] = useState('');
  const [search, setSearch] = useState('');
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string; problems?: string[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const amount = (r: ToolRow) => (r.rate != null && r.quantity != null ? r.rate * r.quantity : null);
  const total = rows.reduce((n, r) => n + (amount(r) ?? 0), 0);

  const q = search.trim().toLowerCase();
  const filteredRows = q
    ? rows.filter((r) => `${r.code ?? ''} ${r.name} ${r.specification ?? ''} ${r.remark ?? ''}`.toLowerCase().includes(q))
    : rows;

  async function importFile(file: File) {
    setImporting(true);
    setImportMsg(null);
    const fd = new FormData();
    fd.append('file', file);
    fd.append('orgNodeId', unitId);
    const res = await fetch('/api/tools-equipment/import', { method: 'POST', body: fd });
    const d = await res.json().catch(() => ({}));
    setImporting(false);
    if (fileRef.current) fileRef.current.value = '';
    if (!res.ok) {
      setImportMsg({ ok: false, text: d.error || 'Import failed.' });
      return;
    }
    setImportMsg({
      ok: true,
      text: `Imported into ${unitName}: ${d.created} new item(s) added, ${d.updated} existing item(s) topped up with the sheet's quantity.`,
      problems: d.problems,
    });
    await api('/api/tools-equipment', 'GET'); // refresh the list
  }

  return (
    <div className="card">
      {canAdd && (
        <>
          <div className="bullet-input-row" style={{ marginBottom: 10, flexWrap: 'wrap' }}>
            <input placeholder="Item name" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: '1 1 180px' }} />
            <input placeholder="Specification" value={specification} onChange={(e) => setSpecification(e.target.value)} style={{ flex: '1 1 160px' }} />
            <input type="number" placeholder="Quantity" value={quantity} onChange={(e) => setQuantity(e.target.value)} style={{ width: 90 }} />
            <input placeholder="Unit (nos, pcs…)" value={unit} onChange={(e) => setUnit(e.target.value)} style={{ width: 120 }} />
            <input type="number" placeholder="Rate" value={rate} onChange={(e) => setRate(e.target.value)} style={{ width: 100 }} />
            <input
              type="number"
              placeholder="Min. level"
              title="Alert the store when available stock falls to this level"
              value={minStock}
              onChange={(e) => setMinStock(e.target.value)}
              style={{ width: 100 }}
            />
            <input placeholder="Remark" value={remark} onChange={(e) => setRemark(e.target.value)} style={{ flex: '1 1 160px' }} />
            <button
              className="btn btn-primary"
              type="button"
              onClick={async () => {
                if (!name.trim()) return;
                setAddMsg('');
                const r = await api('/api/tools-equipment', 'POST', {
                  name: name.trim(),
                  specification: specification.trim() || null,
                  rate: rate === '' ? null : Number(rate),
                  quantity: quantity === '' ? null : Number(quantity),
                  unit: unit.trim() || null,
                  remark: remark.trim() || null,
                  minStock: minStock === '' ? null : Number(minStock),
                  orgNodeId: unitId,
                });
                if (r?.mergedInto) {
                  setAddMsg(
                    `${r.code ? r.code + ' · ' : ''}${r.name}${r.specification ? ' — ' + r.specification : ''} was already in ${unitName}` +
                      (quantity !== '' ? ` — added ${quantity} to its stock (now ${r.quantity ?? '—'}${r.unit ? ' ' + r.unit : ''}).` : ' — no new item created.')
                  );
                } else if (r) {
                  setAddMsg(`Added ${r.code ? r.code + ' · ' : ''}${r.name}.`);
                }
                if (r) {
                  setMinStock('');
                  setName('');
                  setSpecification('');
                  setRate('');
                  setQuantity('');
                  setUnit('');
                  setRemark('');
                }
              }}
            >
              Add
            </button>
          </div>
          {addMsg && (
            <div className="meta" style={{ marginTop: -4, marginBottom: 10, color: 'var(--color-primary-green)', fontWeight: 600 }}>
              {addMsg}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) importFile(f);
              }}
            />
            <button className="btn btn-secondary" type="button" disabled={importing} onClick={() => fileRef.current?.click()}>
              {importing ? 'Importing…' : `Import from Excel into ${unitName}`}
            </button>
            <a className="btn btn-secondary" href="/api/tools-equipment/import">
              Download Excel template
            </a>
            <span className="meta">Columns: Item Name, Specification, Quantity, Unit, Rate, Amount, Remark</span>
          </div>
          {importMsg && (
            <div className="meta" style={{ marginBottom: 12, color: importMsg.ok ? 'var(--color-primary-green)' : 'var(--danger)', fontWeight: 600 }}>
              {importMsg.text}
              {importMsg.problems && importMsg.problems.length > 0 && (
                <ul style={{ margin: '4px 0 0', fontWeight: 400, color: 'var(--text-muted)' }}>
                  {importMsg.problems.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
      <div className="field" style={{ maxWidth: 280, marginBottom: 10 }}>
        <label>Search</label>
        <input type="text" placeholder="Search item, specification, remark…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="table-scroll">
      <table className="plan-table">
        <thead>
          <tr>
            <th>Sl. No.</th>
            <th>Code</th>
            <th>Item Name</th>
            <th>Specification</th>
            <th>Quantity</th>
            <th>Unit</th>
            <th title="Alert the store when available stock falls to this level">Min. level</th>
            <th>Rate</th>
            <th>Amount</th>
            <th>Remark</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {filteredRows.map((r, i) => (
            <EditableRow key={r.id} style={{ opacity: r.active ? 1 : 0.5 }}>
              <td>{i + 1}</td>
              <td>
                <EditableText
                  value={r.code || ''}
                  placeholder="code"
                  width={90}
                  onCommit={(v) => v.trim() && v.trim().toUpperCase() !== r.code && api(`/api/tools-equipment/${r.id}`, 'PATCH', { code: v.trim() })}
                />
              </td>
              <td>
                <EditableText value={r.name} width={170} onCommit={(v) => v.trim() && api(`/api/tools-equipment/${r.id}`, 'PATCH', { name: v.trim() })} />
              </td>
              <td>
                <EditableText
                  value={r.specification || ''}
                  placeholder="—"
                  width={150}
                  onCommit={(v) => api(`/api/tools-equipment/${r.id}`, 'PATCH', { specification: v.trim() || null })}
                />
              </td>
              <td>
                <EditableNumber
                  value={r.quantity}
                  width={65}
                  placeholder="qty"
                  onCommit={(v) => api(`/api/tools-equipment/${r.id}`, 'PATCH', { quantity: v })}
                />
              </td>
              <td>
                <EditableText
                  value={r.unit || ''}
                  placeholder="unit"
                  width={60}
                  onCommit={(v) => api(`/api/tools-equipment/${r.id}`, 'PATCH', { unit: v.trim() || null })}
                />
              </td>
              <td>
                <EditableNumber value={r.minStock} width={65} placeholder="—" onCommit={(v) => api(`/api/tools-equipment/${r.id}`, 'PATCH', { minStock: v })} />
              </td>
              <td>
                <EditableNumber value={r.rate} width={80} onCommit={(v) => api(`/api/tools-equipment/${r.id}`, 'PATCH', { rate: v })} />
              </td>
              <td>{amount(r) != null ? amount(r)!.toLocaleString() : '—'}</td>
              <td>
                <EditableText
                  value={r.remark || ''}
                  placeholder="—"
                  width={150}
                  onCommit={(v) => api(`/api/tools-equipment/${r.id}`, 'PATCH', { remark: v.trim() || null })}
                />
              </td>
              <td>
                <RowActions
                  id={r.id}
                  active={r.active}
                  onToggle={() => api(`/api/tools-equipment/${r.id}`, 'PATCH', { active: !r.active })}
                  onDelete={() => api(`/api/tools-equipment/${r.id}`, 'DELETE')}
                />
              </td>
            </EditableRow>
          ))}
          {filteredRows.length === 0 && (
            <tr>
              <td colSpan={11} style={{ color: 'var(--text-muted)' }}>
                {rows.length === 0 ? `None yet for ${unitName}.` : `No items match your search in ${unitName}.`}
              </td>
            </tr>
          )}
          {rows.length > 0 && !q && (
            <tr>
              <td colSpan={8} style={{ textAlign: 'right', fontWeight: 700 }}>
                Total
              </td>
              <td style={{ fontWeight: 700 }}>{total.toLocaleString()}</td>
              <td colSpan={2}></td>
            </tr>
          )}
        </tbody>
      </table>
      </div>

    </div>
  );
}

type SodGroupRow = {
  id: string;
  order: number;
  label: string;
  members: { id: string; user: { id: string; name: string; designation: string | null } }[];
};

function SodTab() {
  const [anchorMonday, setAnchorMonday] = useState('');
  const [rotateEvery, setRotateEvery] = useState<'WEEKLY' | 'MONTHLY'>('WEEKLY');
  const [groups, setGroups] = useState<SodGroupRow[]>([]);
  const [users, setUsers] = useState<{ id: string; name: string; designation: string | null }[]>([]);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const load = async () => {
    const [s, g, u] = await Promise.all([
      fetch('/api/sod-settings').then((r) => r.json()),
      fetch('/api/sod-groups').then((r) => r.json()),
      fetch('/api/users?management=1').then((r) => r.json()),
    ]);
    setAnchorMonday(s?.anchorMonday ? s.anchorMonday.slice(0, 10) : '');
    setRotateEvery(s?.rotateEvery === 'MONTHLY' ? 'MONTHLY' : 'WEEKLY');
    setGroups(Array.isArray(g) ? g : []);
    setUsers(Array.isArray(u) ? u : []);
  };

  useEffect(() => {
    load();
  }, []);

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

  async function saveAnchor(e: React.FormEvent) {
    e.preventDefault();
    if (!anchorMonday) return;
    const r = await api('/api/sod-settings', 'PATCH', { anchorMonday, rotateEvery });
    if (r) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    }
  }

  return (
    <div>
      <div className="card">
        <h3>Rotation Anchor</h3>
        <form onSubmit={saveAnchor} style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Anchor Monday</label>
            <DateField value={anchorMonday} onChange={setAnchorMonday} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Rotate</label>
            <select value={rotateEvery} onChange={(e) => setRotateEvery(e.target.value as 'WEEKLY' | 'MONTHLY')}>
              <option value="WEEKLY">Every week</option>
              <option value="MONTHLY">Every month</option>
            </select>
          </div>
          <button className="btn btn-primary">{saved ? 'Saved ✓' : 'Save'}</button>
        </form>
      </div>

      {error && (
        <div className="card" style={{ borderColor: '#b03434', color: '#b03434' }}>
          {error}
        </div>
      )}

      {groups.map((g) => (
        <div className="card" key={g.id}>
          <h3>{g.label}</h3>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
            {g.members.length === 0 && <span className="meta">No one assigned yet.</span>}
            {g.members.map((m) => (
              <span key={m.id} className="tag tag-draft" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {m.user.name}
                <button
                  type="button"
                  onClick={() => api(`/api/sod-groups/${g.id}/members/${m.user.id}`, 'DELETE')}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: 0, fontWeight: 700 }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <select
            value=""
            onChange={(e) => e.target.value && api(`/api/sod-groups/${g.id}/members`, 'POST', { userId: e.target.value })}
          >
            <option value="">+ Add a person…</option>
            {users
              .filter((u) => !g.members.some((m) => m.user.id === u.id))
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
          </select>
        </div>
      ))}
    </div>
  );
}

type JoiningRow = { kind: string; id: string; name: string; eid: string | null; detail: string; department: string; joiningDate: string | null; phase: string; phaseLabel: string };

/** Joining dates decide observation / probation and paid leave under the leave policy. */
function JoiningDatesTab() {
  const [rows, setRows] = useState<JoiningRow[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [search, setSearch] = useState('');
  const [phase, setPhase] = useState('all');
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/master-data/joining-dates');
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return setError(d.error || 'Could not load joining dates.');
    setRows(d.rows || []);
    setCanEdit(!!d.canEdit);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveDate(row: JoiningRow, next: string) {
    const k = `${row.kind}:${row.id}`;
    setSavingKey(k);
    setError('');
    try {
      const res = await fetch('/api/master-data/joining-dates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: row.kind, id: row.id, joiningDate: next || null }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(`${row.name}: ${d.error || 'could not save.'}`);
      }
      await load();
    } finally {
      setSavingKey(null);
    }
  }

  const q = search.trim().toLowerCase();
  const visible = rows.filter(
    (r) => (phase === 'all' || r.phase === phase) && (!q || `${r.name} ${r.eid || ''} ${r.detail} ${r.department}`.toLowerCase().includes(q))
  );
  const notSet = rows.filter((r) => !r.joiningDate).length;

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15 }}>Joining Dates ({visible.length})</h3>
          <div className="meta">
            Decides each person&apos;s leave: first 3 months observation, next 3 months probation (Leave Without Pay only), then paid leave.
            {notSet > 0 && ` ${notSet} still without a date; the policy isn't checked for them.`}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select value={phase} onChange={(e) => setPhase(e.target.value)} style={{ width: 'auto' }}>
            <option value="all">All</option>
            <option value="UNKNOWN">Joining date not set</option>
            <option value="OBSERVATION">Observation (0–3 months)</option>
            <option value="PROBATION">Probation (3–6 months)</option>
            <option value="CONFIRMED">Confirmed (6+ months)</option>
          </select>
          <input type="text" placeholder="Search name, EID…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 220 }} />
        </div>
      </div>
      {error && <div style={{ color: 'var(--danger)', fontSize: 13 }}>{error}</div>}
      <div className="table-scroll">
        <table className="plan-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>EID</th>
              <th>Department</th>
              <th>Service stage</th>
              <th>Joining date</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => {
              const k = `${r.kind}:${r.id}`;
              return (
                <tr key={k}>
                  <td>
                    <b>{r.name}</b>
                    <div className="meta">{r.detail}</div>
                  </td>
                  <td>{r.eid || '—'}</td>
                  <td>{r.department}</td>
                  <td>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: 999,
                        whiteSpace: 'nowrap',
                        background: r.phase === 'CONFIRMED' ? '#dcfce7' : r.phase === 'UNKNOWN' ? '#f3f4f6' : '#fef3c7',
                        color: r.phase === 'CONFIRMED' ? '#166534' : r.phase === 'UNKNOWN' ? '#4b5563' : '#92400e',
                      }}
                    >
                      {r.phaseLabel}
                    </span>
                  </td>
                  <td>
                    {canEdit ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <input
                          type="date"
                          aria-label={`Joining date for ${r.name}`}
                          defaultValue={r.joiningDate || ''}
                          key={`${k}:${r.joiningDate || ''}`}
                          onBlur={(e) => {
                            if (e.target.value !== (r.joiningDate || '')) void saveDate(r, e.target.value);
                          }}
                          style={{ width: 'auto' }}
                        />
                        {savingKey === k && <span className="meta">Saving…</span>}
                      </div>
                    ) : (
                      <b>{r.joiningDate || 'Not set'}</b>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
