'use client';

import { useEffect, useState, useCallback } from 'react';
import { FUEL_ITEMS, LEGACY_FUEL_ITEM, MESS_ITEM, fuelAmount } from '@/lib/inventoryItems';
import PdfButtons from '@/components/PdfButtons';
import HrExpenditureCard from '@/components/HrExpenditureCard';
import { useSession } from 'next-auth/react';
import { useAccess } from '@/lib/useAccess';

type OrgNode = { id: string; name: string; type: string };

type GeneralAdminCost = {
  id: string;
  description: string;
  amount: number;
  remarks: string | null;
  createdBy: { id: string; name: string } | null;
};

type InventoryExpenseEntry = {
  id: string;
  itemLabel: string;
  headCount: number | null;
  amount: number | null;
  litres: number | null;
  rate: number | null;
};
type CapitalExpenditureMaterial = {
  id: string;
  location: string;
  amount: number;
  materialReturned: number;
  remarks: string | null;
  createdBy: { id: string; name: string } | null;
};

type Dist = {
  id: string;
  projectName: string;
  distributionDate: string;
  status: 'DRAFT' | 'PUBLISHED';
  workPlan: { id: string; meetingDate: string } | null;
  generalAdminCosts: GeneralAdminCost[];
  inventoryExpenseEntries: InventoryExpenseEntry[];
  capitalExpenditureMaterials: CapitalExpenditureMaterial[];
};

// The day's Daily Work Report export plus its four expenditure sections
// (C/D/E/F) — split out of the Work Distribution page (which stays focused
// on dispatching workers/tools) into its own menu, same underlying
// WorkDistribution row and API route, just a different view of it.
export default function WorkReportDetailPage({ params }: { params: { id: string } }) {
  const { data: session } = useSession();
  const { has } = useAccess();
  const [dist, setDist] = useState<Dist | null>(null);
  const [myNodes, setMyNodes] = useState<OrgNode[]>([]);
  const [error, setError] = useState('');

  const role = (session?.user as any)?.role;
  const isAdminOrDirector = role === 'ADMIN' || role === 'DIRECTOR';
  const locked = dist?.status === 'PUBLISHED';

  const load = useCallback(async () => {
    const res = await fetch(`/api/work-distributions/${params.id}`);
    if (res.ok) setDist(await res.json());
  }, [params.id]);

  useEffect(() => {
    load();
    fetch('/api/org/my-nodes').then((r) => r.json()).then((d) => setMyNodes(Array.isArray(d) ? d : []));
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

  if (!dist) return <p>Loading…</p>;

  return (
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
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a className="btn btn-secondary" href={`/work-distributions/${dist.id}`}>
            ← Work Distribution for this day
          </a>
          <PdfButtons href={`/api/work-distributions/${dist.id}/daily-report`} label="Export Daily Work Report" title="Daily Work Report" />
        </div>
      </div>

      {error && (
        <div className="card" style={{ borderColor: '#b03434', color: '#b03434' }}>
          {error}
        </div>
      )}

      {(session?.user as any)?.site === 'vcsc2' && <HrExpenditureCard distId={dist.id} />}

      <GeneralAdminCostsCard
        costs={dist.generalAdminCosts}
        locked={locked}
        canEdit={isAdminOrDirector || myNodes.some((n) => n.name === 'Construction & Safety Supervision')}
        onAdd={(v) => api(`/api/work-distributions/${dist.id}/general-admin-costs`, 'POST', v)}
        onRemove={(costId) => api(`/api/work-distributions/${dist.id}/general-admin-costs/${costId}`, 'DELETE')}
        onUpdate={(costId, data) => api(`/api/work-distributions/${dist.id}/general-admin-costs/${costId}`, 'PATCH', data)}
      />

      <InventoryExpenseCard
        entries={dist.inventoryExpenseEntries}
        locked={locked}
        canEdit={has('inventoryExpense', role === 'ADMIN')}
        onUpdate={(itemLabel, data) => api(`/api/work-distributions/${dist.id}/inventory-expense`, 'PATCH', { itemLabel, ...data })}
      />

      <CapitalExpenditureMaterialsCard
        materials={dist.capitalExpenditureMaterials}
        locked={locked}
        canEdit={isAdminOrDirector || myNodes.some((n) => n.name === 'Store & Procurement Section')}
        onAdd={(v) => api(`/api/work-distributions/${dist.id}/capital-expenditure-materials`, 'POST', v)}
        onRemove={(costId) => api(`/api/work-distributions/${dist.id}/capital-expenditure-materials/${costId}`, 'DELETE')}
        onUpdate={(costId, data) => api(`/api/work-distributions/${dist.id}/capital-expenditure-materials/${costId}`, 'PATCH', data)}
      />

    </div>
  );
}

function GeneralAdminCostsCard({
  costs,
  locked,
  canEdit,
  onAdd,
  onRemove,
  onUpdate,
}: {
  costs: GeneralAdminCost[];
  locked: boolean;
  canEdit: boolean;
  onAdd: (v: { description: string; amount: number; remarks: string }) => void;
  onRemove: (costId: string) => void;
  onUpdate: (costId: string, data: { description?: string; amount?: string; remarks?: string }) => void;
}) {
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [remarks, setRemarks] = useState('');

  const total = costs.reduce((sum, c) => sum + c.amount, 0);
  const editable = !locked && canEdit;

  return (
    <div className="card">
      <h3>General &amp; Administrative Costs</h3>

      {costs.length === 0 && <p style={{ color: 'var(--text-muted)' }}>None entered for this day.</p>}
      {costs.length > 0 && (
        <table className="plan-table">
          <thead>
            <tr>
              <th>Description</th>
              <th>Amount</th>
              <th>Remarks</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {costs.map((c) => (
              <tr key={c.id}>
                <td>
                  {editable ? (
                    <input
                      defaultValue={c.description}
                      key={`${c.id}-desc-${c.description}`}
                      onBlur={(e) => e.target.value.trim() && e.target.value !== c.description && onUpdate(c.id, { description: e.target.value })}
                      style={{ width: '100%' }}
                    />
                  ) : (
                    c.description
                  )}
                </td>
                <td>
                  {editable ? (
                    <input
                      type="number"
                      min={0}
                      defaultValue={c.amount}
                      key={`${c.id}-amt-${c.amount}`}
                      onBlur={(e) => e.target.value && Number(e.target.value) !== c.amount && onUpdate(c.id, { amount: e.target.value })}
                      style={{ width: 100 }}
                    />
                  ) : (
                    c.amount.toLocaleString()
                  )}
                </td>
                <td>
                  {editable ? (
                    <input
                      defaultValue={c.remarks ?? ''}
                      key={`${c.id}-rem-${c.remarks}`}
                      onBlur={(e) => e.target.value !== (c.remarks ?? '') && onUpdate(c.id, { remarks: e.target.value })}
                      style={{ width: '100%' }}
                    />
                  ) : (
                    c.remarks || '—'
                  )}
                </td>
                <td>
                  {editable && (
                    <button type="button" className="icon-btn" title="Remove" onClick={() => onRemove(c.id)}>
                      ×
                    </button>
                  )}
                </td>
              </tr>
            ))}
            <tr style={{ fontWeight: 700 }}>
              <td>Total</td>
              <td>{total.toLocaleString()}</td>
              <td></td>
              <td></td>
            </tr>
          </tbody>
        </table>
      )}

      {!locked && canEdit && (
        <div className="bullet-input-row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
          <input placeholder="Description" value={description} onChange={(e) => setDescription(e.target.value)} style={{ flex: '1 1 220px' }} />
          <input
            type="number"
            min={0}
            placeholder="Amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            style={{ width: 110 }}
          />
          <input placeholder="Remarks (optional)" value={remarks} onChange={(e) => setRemarks(e.target.value)} style={{ flex: '1 1 200px' }} />
          <button
            className="btn btn-primary"
            type="button"
            disabled={!description.trim() || !amount}
            onClick={() => {
              onAdd({ description: description.trim(), amount: Number(amount), remarks: remarks.trim() });
              setDescription('');
              setAmount('');
              setRemarks('');
            }}
          >
            Add
          </button>
        </div>
      )}
    </div>
  );
}

// D and F share the same shape: a fixed row per label (from the printed
// template), Admin/head fills in a couple of raw numbers, everything else is
// computed. `key={label + '-' + value}` on each input forces it to reset to
// the latest server value after a successful save, same trick used for the
// tool-quantity editor elsewhere.
function InventoryExpenseCard({
  entries,
  locked,
  canEdit,
  onUpdate,
}: {
  entries: InventoryExpenseEntry[];
  locked: boolean;
  canEdit: boolean;
  onUpdate: (itemLabel: string, data: { headCount?: string; amount?: string; litres?: string; rate?: string }) => void;
}) {
  const byLabel = new Map(entries.map((e) => [e.itemLabel, e]));
  const editable = !locked && canEdit;
  const fmt = (n: number | null) => (n == null ? '—' : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  // A number cell: an input while editable, else the value. key= resets it to the saved value after each save.
  const cell = (label: string, field: 'headCount' | 'amount' | 'litres' | 'rate', value: number | null, width: number, step?: string) =>
    editable ? (
      <input
        type="number"
        min={0}
        step={step}
        defaultValue={value ?? ''}
        key={`${label}-${field}-${value}`}
        onBlur={(ev) => ev.target.value !== String(value ?? '') && onUpdate(label, { [field]: ev.target.value })}
        style={{ width }}
      />
    ) : value == null ? (
      '—'
    ) : (
      value
    );

  const mess = byLabel.get(MESS_ITEM);
  const messRate = mess?.headCount && mess.amount != null ? mess.amount / mess.headCount : null;
  const fuelRows = FUEL_ITEMS.map((f) => {
    const e = byLabel.get(f.label);
    return { ...f, litres: e?.litres ?? null, rate: e?.rate ?? null, amount: fuelAmount(e?.litres, e?.rate) };
  });
  // The single "Fuel" row from before Petrol/Diesel were split — only shown if something was entered.
  const legacy = byLabel.get(LEGACY_FUEL_ITEM);
  const legacyAmount = legacy?.amount ?? null;
  const fuelTotal = fuelRows.reduce((s, r) => s + (r.amount ?? 0), 0) + (legacyAmount ?? 0);
  const total = (mess?.amount ?? 0) + fuelTotal;

  return (
    <div className="card">
      <h3>Inventory Expense</h3>
      <table className="plan-table">
        <thead>
          <tr>
            <th>Description</th>
            <th>Head Count</th>
            <th>Amount</th>
            <th>Rate</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{MESS_ITEM}</td>
            <td>{cell(MESS_ITEM, 'headCount', mess?.headCount ?? null, 80)}</td>
            <td>{cell(MESS_ITEM, 'amount', mess?.amount ?? null, 110, 'any')}</td>
            <td>{messRate != null ? messRate.toFixed(2) : '—'}</td>
          </tr>
        </tbody>
      </table>

      <table className="plan-table" style={{ marginTop: 14 }}>
        <thead>
          <tr>
            <th>Fuel</th>
            <th>Litres</th>
            <th>Rate (per litre)</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {fuelRows.map((r) => (
            <tr key={r.label}>
              <td>{r.name}</td>
              <td>{cell(r.label, 'litres', r.litres, 90, 'any')}</td>
              <td>{cell(r.label, 'rate', r.rate, 90, 'any')}</td>
              <td>{fmt(r.amount)}</td>
            </tr>
          ))}
          {legacyAmount != null && (
            <tr>
              <td>
                Fuel <span className="meta">(entered before Petrol/Diesel)</span>
              </td>
              <td>—</td>
              <td>—</td>
              <td>{fmt(legacyAmount)}</td>
            </tr>
          )}
          <tr style={{ fontWeight: 700, background: 'var(--bg-subtle)' }}>
            <td colSpan={3}>Fuel total</td>
            <td>{fmt(fuelTotal)}</td>
          </tr>
        </tbody>
      </table>
      <div className="meta" style={{ marginTop: 10, textAlign: 'right' }}>
        Amount = Litres × Rate · Inventory Expense total: <strong style={{ color: 'var(--text-main)' }}>{fmt(total)}</strong>
      </div>
    </div>
  );
}
function CapitalExpenditureMaterialsCard({
  materials,
  locked,
  canEdit,
  onAdd,
  onRemove,
  onUpdate,
}: {
  materials: CapitalExpenditureMaterial[];
  locked: boolean;
  canEdit: boolean;
  onAdd: (v: { location: string; amount: number; materialReturned: number; remarks: string }) => void;
  onRemove: (costId: string) => void;
  onUpdate: (costId: string, data: { location?: string; amount?: string; materialReturned?: string; remarks?: string }) => void;
}) {
  const [location, setLocation] = useState('');
  const [amount, setAmount] = useState('');
  const [materialReturned, setMaterialReturned] = useState('');
  const [remarks, setRemarks] = useState('');
  const editable = !locked && canEdit;

  return (
    <div className="card">
      <h3>Capital Expenditure - Material</h3>

      {materials.length === 0 && <p style={{ color: 'var(--text-muted)' }}>None entered for this day.</p>}
      {materials.length > 0 && (
        <table className="plan-table">
          <thead>
            <tr>
              <th>Location</th>
              <th>Amount</th>
              <th>Material Returned</th>
              <th>Net Amount</th>
              <th>Remarks</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {materials.map((m) => (
              <tr key={m.id}>
                <td>
                  {editable ? (
                    <input
                      defaultValue={m.location}
                      key={`${m.id}-loc-${m.location}`}
                      onBlur={(e) => e.target.value.trim() && e.target.value !== m.location && onUpdate(m.id, { location: e.target.value })}
                      style={{ width: '100%' }}
                    />
                  ) : (
                    m.location
                  )}
                </td>
                <td>
                  {editable ? (
                    <input
                      type="number"
                      min={0}
                      defaultValue={m.amount}
                      key={`${m.id}-amt-${m.amount}`}
                      onBlur={(e) => e.target.value && Number(e.target.value) !== m.amount && onUpdate(m.id, { amount: e.target.value })}
                      style={{ width: 90 }}
                    />
                  ) : (
                    m.amount.toLocaleString()
                  )}
                </td>
                <td>
                  {editable ? (
                    <input
                      type="number"
                      min={0}
                      defaultValue={m.materialReturned}
                      key={`${m.id}-mr-${m.materialReturned}`}
                      onBlur={(e) => Number(e.target.value || 0) !== m.materialReturned && onUpdate(m.id, { materialReturned: e.target.value })}
                      style={{ width: 90 }}
                    />
                  ) : (
                    m.materialReturned.toLocaleString()
                  )}
                </td>
                <td>{(m.amount - m.materialReturned).toLocaleString()}</td>
                <td>
                  {editable ? (
                    <input
                      defaultValue={m.remarks ?? ''}
                      key={`${m.id}-rem-${m.remarks}`}
                      onBlur={(e) => e.target.value !== (m.remarks ?? '') && onUpdate(m.id, { remarks: e.target.value })}
                      style={{ width: '100%' }}
                    />
                  ) : (
                    m.remarks || '—'
                  )}
                </td>
                <td>
                  {editable && (
                    <button type="button" className="icon-btn" title="Remove" onClick={() => onRemove(m.id)}>
                      ×
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {!locked && canEdit && (
        <div className="bullet-input-row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
          <input placeholder="Location" value={location} onChange={(e) => setLocation(e.target.value)} style={{ flex: '1 1 180px' }} />
          <input type="number" min={0} placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 100 }} />
          <input
            type="number"
            min={0}
            placeholder="Material Returned"
            value={materialReturned}
            onChange={(e) => setMaterialReturned(e.target.value)}
            style={{ width: 130 }}
          />
          <input placeholder="Remarks (optional)" value={remarks} onChange={(e) => setRemarks(e.target.value)} style={{ flex: '1 1 160px' }} />
          <button
            className="btn btn-primary"
            type="button"
            disabled={!location.trim() || !amount}
            onClick={() => {
              onAdd({
                location: location.trim(),
                amount: Number(amount),
                materialReturned: materialReturned ? Number(materialReturned) : 0,
                remarks: remarks.trim(),
              });
              setLocation('');
              setAmount('');
              setMaterialReturned('');
              setRemarks('');
            }}
          >
            Add
          </button>
        </div>
      )}
    </div>
  );
}
