'use client';

import { useEffect, useState, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { Combobox } from '@/components/Combobox';
import { toLocalISODate } from '@/lib/format';

type VehicleOption = { id: string; driverName: string; vehicle: string | null; vehicleNumberPlate: string | null; rate: number | null };
type WorkerOption = { id: string; name: string; designation: string; dailyWage: number | null };
type ToolOption = { id: string; name: string; rate: number | null; unit: string | null };

type EngagementRecord = {
  id: string;
  date: string;
  site: string;
  kmHr: number | null;
  rate: number | null;
  workExecuted: string | null;
  driverVehicle: VehicleOption;
  createdBy: { id: string; name: string } | null;
};

type LabourLine = { id: string; regularHours: number | null; otHours: number | null; dayWage: number | null; worker: WorkerOption };
type MaterialLine = { id: string; qty: number | null; unit: string | null; rate: number | null; remarks: string | null; tool: ToolOption };
type MaintenanceRecordFull = {
  id: string;
  date: string;
  site: string;
  driverVehicle: VehicleOption;
  dayWorkDetail: string[];
  overtimeDetail: string[];
  labourLines: LabourLine[];
  materialLines: MaterialLine[];
  createdBy: { id: string; name: string } | null;
};

function money(n: number) {
  return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function vehicleLabel(v: VehicleOption) {
  return `${v.driverName}${v.vehicle ? ` — ${v.vehicle}` : ''}${v.vehicleNumberPlate ? ` (${v.vehicleNumberPlate})` : ''}`;
}
function amountOf(r: { kmHr: number | null; rate: number | null }) {
  return r.kmHr != null && r.rate != null ? r.kmHr * r.rate : null;
}
function labourAmount(l: { dayWage: number | null; regularHours: number | null; otHours: number | null }) {
  if (l.dayWage == null) return null;
  return l.dayWage * ((l.regularHours ?? 0) / 8 + (l.otHours ?? 0) / 5);
}
function materialAmount(m: { qty: number | null; rate: number | null }) {
  return m.qty != null && m.rate != null ? m.qty * m.rate : null;
}
function monthStart(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}
function monthEnd(d: Date) {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
}
function addMonths(d: Date, n: number) {
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
}
function fmtISODate(d: Date) {
  return toLocalISODate(d);
}
function fmtMonth(d: Date) {
  return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(d);
}

type Api = (url: string, method: string, body?: any) => Promise<any>;

export default function VehicleEngagementPage() {
  const { data: session } = useSession();

  // Admin explicitly excluded (confirmed decision) — Director keeps full
  // access. Uses the dedicated endpoint rather than /api/org/my-nodes,
  // which still carries the usual Admin/Director "every node" bypass and
  // would incorrectly grant this to Admin too.
  const [allowed, setAllowed] = useState(false);
  const [tab, setTab] = useState<'engagement' | 'maintenance'>('engagement');
  const [month, setMonth] = useState<Date>(() => monthStart(new Date()));
  const [vehicles, setVehicles] = useState<VehicleOption[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!session?.user) return;
    fetch('/api/org/can-access-vehicle-engagement')
      .then((r) => r.json())
      .then((d) => setAllowed(!!d?.allowed));
  }, [session?.user]);

  useEffect(() => {
    if (!allowed) return;
    fetch('/api/drivers?activeOnly=1')
      .then((r) => r.json())
      .then((d) => setVehicles(Array.isArray(d) ? d : []));
  }, [allowed]);

  const api: Api = async (url, method, body) => {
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
    return res.json();
  };

  if (!session?.user) return null;

  return (
    <div>
      <div className="top-actions">
        <div>
          <h1>Vehicle Engagement</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 13.5, margin: 0 }}>
            Daily vehicle/machinery records — Mechanical unit only.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="icon-btn" type="button" onClick={() => setMonth(addMonths(month, -1))} title="Previous month">
            ‹
          </button>
          <strong style={{ whiteSpace: 'nowrap' }}>{fmtMonth(month)}</strong>
          <button className="icon-btn" type="button" onClick={() => setMonth(addMonths(month, 1))} title="Next month">
            ›
          </button>
          <button className="btn btn-secondary" type="button" onClick={() => setMonth(monthStart(new Date()))}>
            This month
          </button>
        </div>
      </div>

      {!allowed && (
        <p className="locked-note">
          Only Director or the Mechanical unit head can view this — not Admin. Ask Admin to assign you as Mechanical
          unit head under "Org Chart &amp; Heads" if this is incorrect.
        </p>
      )}

      {allowed && (
        <>
          <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
            <button className={`btn ${tab === 'engagement' ? 'btn-primary' : 'btn-secondary'}`} type="button" onClick={() => setTab('engagement')}>
              Engagement
            </button>
            <button className={`btn ${tab === 'maintenance' ? 'btn-primary' : 'btn-secondary'}`} type="button" onClick={() => setTab('maintenance')}>
              Maintenance
            </button>
          </div>

          {error && (
            <div className="card" style={{ borderColor: '#b03434', color: '#b03434' }}>
              {error}
            </div>
          )}

          {tab === 'engagement' && <EngagementTab month={month} vehicles={vehicles} api={api} />}
          {tab === 'maintenance' && <MaintenanceTab month={month} vehicles={vehicles} api={api} />}
        </>
      )}
    </div>
  );
}

// ============================= ENGAGEMENT =============================

function EngagementTab({ month, vehicles, api }: { month: Date; vehicles: VehicleOption[]; api: Api }) {
  const [allRecords, setRecords] = useState<EngagementRecord[]>([]);
  const [siteFilter, setSiteFilter] = useState('');

  const load = useCallback(() => {
    fetch(`/api/vehicle-engagement?start=${fmtISODate(monthStart(month))}&end=${monthEnd(month).toISOString()}`)
      .then((r) => r.json())
      .then((d) => setRecords(Array.isArray(d) ? d : []));
  }, [month]);

  useEffect(() => {
    load();
  }, [load]);

  const allSites = [...new Set(allRecords.map((r) => r.site).filter(Boolean))].sort();
  // A site filter that no longer exists in this month (e.g. after changing month) shows everything.
  const activeSite = allSites.includes(siteFilter) ? siteFilter : '';
  const records = activeSite ? allRecords.filter((r) => r.site === activeSite) : allRecords;

  const monthTotal = records.reduce((sum, r) => sum + (amountOf(r) ?? 0), 0);
  const siteTotals = Object.entries(
    records.reduce((acc: Record<string, number>, r) => {
      const key = r.site || '(no site)';
      acc[key] = (acc[key] ?? 0) + (amountOf(r) ?? 0);
      return acc;
    }, {})
  ).sort((a, b) => b[1] - a[1]);
  const siteSuggestions = allSites;

  return (
    <div>

      <AddEngagementForm
        vehicles={vehicles}
        siteSuggestions={siteSuggestions}
        defaultDate={fmtISODate(new Date())}
        onAdd={async (v) => {
          await api('/api/vehicle-engagement', 'POST', v);
          load();
        }}
      />

      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0 }}>
            {fmtMonth(month)} Records{activeSite ? ` — ${activeSite}` : ''}
          </h3>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select value={activeSite} onChange={(e) => setSiteFilter(e.target.value)} style={{ width: 'auto', minWidth: 150 }}>
              <option value="">All sites</option>
              {allSites.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <a
              className="btn btn-secondary"
              href={`/api/vehicle-engagement/export?month=${fmtISODate(monthStart(month)).slice(0, 7)}${activeSite ? `&site=${encodeURIComponent(activeSite)}` : ''}`}
            >
              Export to Excel
            </a>
          </div>
        </div>
        {records.length === 0 && <p style={{ color: 'var(--text-muted)' }}>No vehicle engagement recorded this month yet.</p>}
        {records.length > 0 && (
          <div className="table-scroll">
            <table className="plan-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Vehicle</th>
                  <th>Site</th>
                  <th>Km/Hr</th>
                  <th>Rate</th>
                  <th>Amount</th>
                  <th>Work Executed</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {records.map((r) => {
                  const amount = amountOf(r);
                  return (
                    <tr key={r.id}>
                      <td>
                        <input
                          type="date"
                          defaultValue={r.date.slice(0, 10)}
                          key={`${r.id}-date-${r.date}`}
                          onBlur={async (e) => {
                            if (!e.target.value) return;
                            await api(`/api/vehicle-engagement/${r.id}`, 'PATCH', { date: e.target.value });
                            load();
                          }}
                          style={{ width: 130 }}
                        />
                      </td>
                      <td>
                        <select
                          defaultValue={r.driverVehicle.id}
                          key={`${r.id}-veh-${r.driverVehicle.id}`}
                          onChange={async (e) => {
                            await api(`/api/vehicle-engagement/${r.id}`, 'PATCH', { driverVehicleId: e.target.value });
                            load();
                          }}
                          style={{ minWidth: 170 }}
                        >
                          {vehicles.map((v) => (
                            <option key={v.id} value={v.id}>
                              {vehicleLabel(v)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input
                          list="site-suggestions"
                          defaultValue={r.site}
                          key={`${r.id}-site-${r.site}`}
                          onBlur={async (e) => {
                            if (!e.target.value.trim() || e.target.value === r.site) return;
                            await api(`/api/vehicle-engagement/${r.id}`, 'PATCH', { site: e.target.value });
                            load();
                          }}
                          style={{ width: 130 }}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          defaultValue={r.kmHr ?? ''}
                          key={`${r.id}-km-${r.kmHr}`}
                          onBlur={async (e) => {
                            await api(`/api/vehicle-engagement/${r.id}`, 'PATCH', { kmHr: e.target.value });
                            load();
                          }}
                          style={{ width: 70 }}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          defaultValue={r.rate ?? ''}
                          key={`${r.id}-rate-${r.rate}`}
                          onBlur={async (e) => {
                            await api(`/api/vehicle-engagement/${r.id}`, 'PATCH', { rate: e.target.value });
                            load();
                          }}
                          style={{ width: 85 }}
                        />
                      </td>
                      <td>{amount != null ? money(amount) : '—'}</td>
                      <td>
                        <input
                          defaultValue={r.workExecuted ?? ''}
                          key={`${r.id}-work-${r.workExecuted}`}
                          onBlur={async (e) => {
                            if (e.target.value === (r.workExecuted ?? '')) return;
                            await api(`/api/vehicle-engagement/${r.id}`, 'PATCH', { workExecuted: e.target.value });
                            load();
                          }}
                          style={{ width: 160 }}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="icon-btn"
                          title="Remove"
                          onClick={async () => {
                            await api(`/api/vehicle-engagement/${r.id}`, 'DELETE');
                            load();
                          }}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
                <tr style={{ fontWeight: 700 }}>
                  <td colSpan={5}>Month Total</td>
                  <td>{money(monthTotal)}</td>
                  <td colSpan={2}></td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>

      {siteTotals.length > 0 && (
        <div className="card">
          <h3>Site-wise Total — {fmtMonth(month)}</h3>
          <table className="plan-table">
            <thead>
              <tr>
                <th>Site</th>
                <th>Total Amount</th>
              </tr>
            </thead>
            <tbody>
              {siteTotals.map(([site, total]) => (
                <tr key={site}>
                  <td>{site}</td>
                  <td>{money(total)}</td>
                </tr>
              ))}
              <tr style={{ fontWeight: 700 }}>
                <td>Total</td>
                <td>{money(monthTotal)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AddEngagementForm({
  vehicles,
  siteSuggestions,
  defaultDate,
  onAdd,
}: {
  vehicles: VehicleOption[];
  siteSuggestions: string[];
  defaultDate: string;
  onAdd: (v: { date: string; driverVehicleId: string; site: string; kmHr: string; rate: string; workExecuted: string }) => void;
}) {
  const [date, setDate] = useState(defaultDate);
  const [driverVehicleId, setDriverVehicleId] = useState('');
  const [site, setSite] = useState('');
  const [kmHr, setKmHr] = useState('');
  const [rate, setRate] = useState('');
  const [workExecuted, setWorkExecuted] = useState('');

  return (
    <div className="card">
      <h3>Add Vehicle Engagement Record</h3>
      <datalist id="site-suggestions">
        {siteSuggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <div className="bullet-input-row" style={{ flexWrap: 'wrap' }}>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} title="Date" style={{ width: 140 }} />
        <Combobox
          sections={[{ label: '', options: vehicles }]}
          value={driverVehicleId}
          onSelect={(id) => {
            setDriverVehicleId(id);
            const v = vehicles.find((x) => x.id === id);
            if (v?.rate != null) setRate(String(v.rate));
          }}
          getLabel={vehicleLabel}
          getSearchText={(v) => `${v.driverName} ${v.vehicle ?? ''} ${v.vehicleNumberPlate ?? ''}`}
          placeholder="Choose vehicle…"
          emptyText="No vehicle matches — add one in Master Data."
        />
        <input list="site-suggestions" placeholder="Site" value={site} onChange={(e) => setSite(e.target.value)} style={{ width: 140 }} />
        <input type="number" min={0} placeholder="Km/Hr" value={kmHr} onChange={(e) => setKmHr(e.target.value)} style={{ width: 80 }} />
        <input type="number" min={0} placeholder="Rate" value={rate} onChange={(e) => setRate(e.target.value)} style={{ width: 90 }} />
        <input placeholder="Work executed" value={workExecuted} onChange={(e) => setWorkExecuted(e.target.value)} style={{ flex: '1 1 180px' }} />
        <button
          className="btn btn-primary"
          type="button"
          disabled={!date || !driverVehicleId || !site.trim()}
          onClick={() => {
            onAdd({ date, driverVehicleId, site: site.trim(), kmHr, rate, workExecuted: workExecuted.trim() });
            setSite('');
            setKmHr('');
            setRate('');
            setWorkExecuted('');
          }}
        >
          Add
        </button>
      </div>
    </div>
  );
}

// ============================= MAINTENANCE =============================

function MaintenanceTab({ month, vehicles, api }: { month: Date; vehicles: VehicleOption[]; api: Api }) {
  const [records, setRecords] = useState<MaintenanceRecordFull[]>([]);
  const [workers, setWorkers] = useState<WorkerOption[]>([]);
  const [tools, setTools] = useState<ToolOption[]>([]);

  const load = useCallback(() => {
    fetch(`/api/maintenance?start=${fmtISODate(monthStart(month))}&end=${monthEnd(month).toISOString()}`)
      .then((r) => r.json())
      .then((d) => setRecords(Array.isArray(d) ? d : []));
  }, [month]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    fetch('/api/workers?activeOnly=1').then((r) => r.json()).then((d) => setWorkers(Array.isArray(d) ? d : []));
    fetch('/api/tools-equipment?activeOnly=1').then((r) => r.json()).then((d) => setTools(Array.isArray(d) ? d : []));
  }, []);

  return (
    <div>

      <AddMaintenanceForm
        vehicles={vehicles}
        defaultDate={fmtISODate(new Date())}
        onAdd={async (v) => {
          await api('/api/maintenance', 'POST', v);
          load();
        }}
      />

      {records.length === 0 && (
        <p style={{ color: 'var(--text-muted)' }}>No maintenance recorded this month yet.</p>
      )}

      {records.map((r) => (
        <MaintenanceRecordCard key={r.id} record={r} vehicles={vehicles} workers={workers} tools={tools} api={api} onChange={load} />
      ))}
    </div>
  );
}

function AddMaintenanceForm({
  vehicles,
  defaultDate,
  onAdd,
}: {
  vehicles: VehicleOption[];
  defaultDate: string;
  onAdd: (v: { date: string; site: string; driverVehicleId: string; dayWorkDetail: string[]; overtimeDetail: string[] }) => void;
}) {
  const [date, setDate] = useState(defaultDate);
  const [site, setSite] = useState('');
  const [driverVehicleId, setDriverVehicleId] = useState('');
  const [dayWorkDetail, setDayWorkDetail] = useState('');
  const [overtimeDetail, setOvertimeDetail] = useState('');

  return (
    <div className="card">
      <h3>Add Maintenance Record</h3>
      <div className="bullet-input-row" style={{ flexWrap: 'wrap' }}>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} title="Date" style={{ width: 140 }} />
        <Combobox
          sections={[{ label: '', options: vehicles }]}
          value={driverVehicleId}
          onSelect={setDriverVehicleId}
          getLabel={vehicleLabel}
          getSearchText={(v) => `${v.driverName} ${v.vehicle ?? ''} ${v.vehicleNumberPlate ?? ''}`}
          placeholder="Choose vehicle…"
          emptyText="No vehicle matches — add one in Master Data."
        />
        <input placeholder="Site" value={site} onChange={(e) => setSite(e.target.value)} style={{ width: 140 }} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 8 }}>
        <div>
          <div className="meta" style={{ marginBottom: 4 }}>
            Day work detail (one line each)
          </div>
          <textarea rows={2} value={dayWorkDetail} onChange={(e) => setDayWorkDetail(e.target.value)} style={{ width: '100%' }} />
        </div>
        <div>
          <div className="meta" style={{ marginBottom: 4 }}>
            Overtime detail (one line each, optional)
          </div>
          <textarea rows={2} value={overtimeDetail} onChange={(e) => setOvertimeDetail(e.target.value)} style={{ width: '100%' }} />
        </div>
      </div>
      <button
        className="btn btn-primary"
        type="button"
        style={{ marginTop: 10 }}
        disabled={!date || !site.trim() || !driverVehicleId}
        onClick={() => {
          onAdd({
            date,
            site: site.trim(),
            driverVehicleId,
            dayWorkDetail: dayWorkDetail.split('\n').map((l) => l.trim()).filter(Boolean),
            overtimeDetail: overtimeDetail.split('\n').map((l) => l.trim()).filter(Boolean),
          });
          setSite('');
          setDriverVehicleId('');
          setDayWorkDetail('');
          setOvertimeDetail('');
        }}
      >
        Add Record
      </button>
    </div>
  );
}

function MaintenanceRecordCard({
  record,
  vehicles,
  workers,
  tools,
  api,
  onChange,
}: {
  record: MaintenanceRecordFull;
  vehicles: VehicleOption[];
  workers: WorkerOption[];
  tools: ToolOption[];
  api: Api;
  onChange: () => void;
}) {
  const labourTotal = record.labourLines.reduce((sum, l) => sum + (labourAmount(l) ?? 0), 0);
  const materialTotal = record.materialLines.reduce((sum, m) => sum + (materialAmount(m) ?? 0), 0);

  const [newWorkerId, setNewWorkerId] = useState('');
  const [newRegularHours, setNewRegularHours] = useState('');
  const [newOtHours, setNewOtHours] = useState('');
  const [newToolId, setNewToolId] = useState('');
  const [newQty, setNewQty] = useState('');
  const [newRemarks, setNewRemarks] = useState('');

  const usedWorkerIds = new Set(record.labourLines.map((l) => l.worker.id));
  const usedToolIds = new Set(record.materialLines.map((m) => m.tool.id));

  return (
    <div className="node-block">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="date"
            defaultValue={record.date.slice(0, 10)}
            key={`${record.id}-date-${record.date}`}
            onBlur={async (e) => {
              if (!e.target.value) return;
              await api(`/api/maintenance/${record.id}`, 'PATCH', { date: e.target.value });
              onChange();
            }}
          />
          <select
            defaultValue={record.driverVehicle.id}
            key={`${record.id}-veh-${record.driverVehicle.id}`}
            onChange={async (e) => {
              await api(`/api/maintenance/${record.id}`, 'PATCH', { driverVehicleId: e.target.value });
              onChange();
            }}
          >
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {vehicleLabel(v)}
              </option>
            ))}
          </select>
          <input
            defaultValue={record.site}
            key={`${record.id}-site-${record.site}`}
            placeholder="Site"
            onBlur={async (e) => {
              if (!e.target.value.trim() || e.target.value === record.site) return;
              await api(`/api/maintenance/${record.id}`, 'PATCH', { site: e.target.value });
              onChange();
            }}
            style={{ width: 130 }}
          />
        </div>
        <button
          className="icon-btn"
          type="button"
          title="Remove this record"
          onClick={async () => {
            await api(`/api/maintenance/${record.id}`, 'DELETE');
            onChange();
          }}
        >
          ×
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 10 }}>
        <div>
          <div className="meta" style={{ marginBottom: 4 }}>
            Day work detail
          </div>
          <textarea
            rows={2}
            defaultValue={record.dayWorkDetail.join('\n')}
            key={`${record.id}-dwd-${record.dayWorkDetail.join('|')}`}
            onBlur={async (e) => {
              const lines = e.target.value.split('\n').map((l) => l.trim()).filter(Boolean);
              await api(`/api/maintenance/${record.id}`, 'PATCH', { dayWorkDetail: lines });
              onChange();
            }}
            style={{ width: '100%' }}
          />
        </div>
        <div>
          <div className="meta" style={{ marginBottom: 4 }}>
            Overtime detail
          </div>
          <textarea
            rows={2}
            defaultValue={record.overtimeDetail.join('\n')}
            key={`${record.id}-otd-${record.overtimeDetail.join('|')}`}
            onBlur={async (e) => {
              const lines = e.target.value.split('\n').map((l) => l.trim()).filter(Boolean);
              await api(`/api/maintenance/${record.id}`, 'PATCH', { overtimeDetail: lines });
              onChange();
            }}
            style={{ width: '100%' }}
          />
        </div>
      </div>

      <div className="meta" style={{ marginTop: 14, marginBottom: 4 }}>
        Work Description of Labour
      </div>
      <div className="table-scroll">
        <table className="plan-table">
          <thead>
            <tr>
              <th>Man Power</th>
              <th>Regular Hr</th>
              <th>OT Hr</th>
              <th>Day Wage</th>
              <th>Amount</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {record.labourLines.map((l) => {
              const amount = labourAmount(l);
              return (
                <tr key={l.id}>
                  <td>
                    {l.worker.name} <span className="meta">({l.worker.designation})</span>
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      defaultValue={l.regularHours ?? ''}
                      key={`${l.id}-rh-${l.regularHours}`}
                      onBlur={async (e) => {
                        await api(`/api/maintenance/${record.id}/labour-lines/${l.id}`, 'PATCH', { regularHours: e.target.value });
                        onChange();
                      }}
                      style={{ width: 65 }}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      defaultValue={l.otHours ?? ''}
                      key={`${l.id}-ot-${l.otHours}`}
                      onBlur={async (e) => {
                        await api(`/api/maintenance/${record.id}/labour-lines/${l.id}`, 'PATCH', { otHours: e.target.value });
                        onChange();
                      }}
                      style={{ width: 65 }}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      defaultValue={l.dayWage ?? ''}
                      key={`${l.id}-dw-${l.dayWage}`}
                      onBlur={async (e) => {
                        await api(`/api/maintenance/${record.id}/labour-lines/${l.id}`, 'PATCH', { dayWage: e.target.value });
                        onChange();
                      }}
                      style={{ width: 75 }}
                    />
                  </td>
                  <td>{amount != null ? money(amount) : '—'}</td>
                  <td>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Remove"
                      onClick={async () => {
                        await api(`/api/maintenance/${record.id}/labour-lines/${l.id}`, 'DELETE');
                        onChange();
                      }}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              );
            })}
            {record.labourLines.length > 0 && (
              <tr style={{ fontWeight: 700 }}>
                <td colSpan={4}>Labour Total</td>
                <td>{money(labourTotal)}</td>
                <td></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="bullet-input-row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
        <Combobox
          sections={[{ label: '', options: workers.filter((w) => !usedWorkerIds.has(w.id)) }]}
          value={newWorkerId}
          onSelect={setNewWorkerId}
          getLabel={(w) => `${w.name} — ${w.designation}`}
          getSearchText={(w) => `${w.name} ${w.designation}`}
          placeholder="Add a worker…"
          emptyText="No worker matches."
        />
        <input type="number" min={0} placeholder="Regular Hr" value={newRegularHours} onChange={(e) => setNewRegularHours(e.target.value)} style={{ width: 90 }} />
        <input type="number" min={0} placeholder="OT Hr" value={newOtHours} onChange={(e) => setNewOtHours(e.target.value)} style={{ width: 80 }} />
        <button
          className="btn btn-secondary"
          type="button"
          disabled={!newWorkerId}
          onClick={async () => {
            await api(`/api/maintenance/${record.id}/labour-lines`, 'POST', { workerId: newWorkerId, regularHours: newRegularHours, otHours: newOtHours });
            setNewWorkerId('');
            setNewRegularHours('');
            setNewOtHours('');
            onChange();
          }}
        >
          + Add worker
        </button>
      </div>

      <div className="meta" style={{ marginTop: 14, marginBottom: 4 }}>
        Material Description
      </div>
      <div className="table-scroll">
        <table className="plan-table">
          <thead>
            <tr>
              <th>Material Used</th>
              <th>Qty</th>
              <th>Unit</th>
              <th>Rate</th>
              <th>Amount</th>
              <th>Remarks</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {record.materialLines.map((m) => {
              const amount = materialAmount(m);
              return (
                <tr key={m.id}>
                  <td>{m.tool.name}</td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      defaultValue={m.qty ?? ''}
                      key={`${m.id}-qty-${m.qty}`}
                      onBlur={async (e) => {
                        await api(`/api/maintenance/${record.id}/material-lines/${m.id}`, 'PATCH', { qty: e.target.value });
                        onChange();
                      }}
                      style={{ width: 65 }}
                    />
                  </td>
                  <td>
                    <input
                      defaultValue={m.unit ?? ''}
                      key={`${m.id}-unit-${m.unit}`}
                      onBlur={async (e) => {
                        await api(`/api/maintenance/${record.id}/material-lines/${m.id}`, 'PATCH', { unit: e.target.value });
                        onChange();
                      }}
                      style={{ width: 60 }}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      defaultValue={m.rate ?? ''}
                      key={`${m.id}-rate-${m.rate}`}
                      onBlur={async (e) => {
                        await api(`/api/maintenance/${record.id}/material-lines/${m.id}`, 'PATCH', { rate: e.target.value });
                        onChange();
                      }}
                      style={{ width: 75 }}
                    />
                  </td>
                  <td>{amount != null ? money(amount) : '—'}</td>
                  <td>
                    <input
                      defaultValue={m.remarks ?? ''}
                      key={`${m.id}-rem-${m.remarks}`}
                      onBlur={async (e) => {
                        if (e.target.value === (m.remarks ?? '')) return;
                        await api(`/api/maintenance/${record.id}/material-lines/${m.id}`, 'PATCH', { remarks: e.target.value });
                        onChange();
                      }}
                      style={{ width: 100 }}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Remove"
                      onClick={async () => {
                        await api(`/api/maintenance/${record.id}/material-lines/${m.id}`, 'DELETE');
                        onChange();
                      }}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              );
            })}
            {record.materialLines.length > 0 && (
              <tr style={{ fontWeight: 700 }}>
                <td colSpan={4}>Material Total</td>
                <td>{money(materialTotal)}</td>
                <td colSpan={2}></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="bullet-input-row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
        <Combobox
          sections={[{ label: '', options: tools.filter((t) => !usedToolIds.has(t.id)) }]}
          value={newToolId}
          onSelect={setNewToolId}
          getLabel={(t) => t.name}
          getSearchText={(t) => t.name}
          placeholder="Material used…"
          emptyText="No tool/equipment matches — add one in Master Data."
        />
        <input type="number" min={0} placeholder="Qty" value={newQty} onChange={(e) => setNewQty(e.target.value)} style={{ width: 70 }} />
        <input placeholder="Remarks" value={newRemarks} onChange={(e) => setNewRemarks(e.target.value)} style={{ width: 120 }} />
        <button
          className="btn btn-secondary"
          type="button"
          disabled={!newToolId}
          onClick={async () => {
            await api(`/api/maintenance/${record.id}/material-lines`, 'POST', { toolId: newToolId, qty: newQty, remarks: newRemarks });
            setNewToolId('');
            setNewQty('');
            setNewRemarks('');
            onChange();
          }}
        >
          + Add material
        </button>
      </div>

      {(record.labourLines.length > 0 || record.materialLines.length > 0) && (
        <div className="meta" style={{ marginTop: 8, fontWeight: 700, color: 'var(--text-main)' }}>
          Grand Total: {money(labourTotal + materialTotal)}
        </div>
      )}
    </div>
  );
}
