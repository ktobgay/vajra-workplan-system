'use client';

import { useEffect, useMemo, useState } from 'react';
import { DateField, MonthField } from '@/components/DateField';
import { Combobox } from '@/components/Combobox';
import { toLocalISODate } from '@/lib/format';
import { itemDisplay } from '@/lib/storeStock';
import { ErrorCard, fmtDate, money, qty, sectionsByStore, thisMonth, type StoreItem } from './shared';

type Receipt = {
  id: string;
  receivedOn: string;
  supplier: string;
  invoiceNo: string | null;
  invoiceDate: string | null;
  amount: number;
  projectSite: string | null;
  remarks: string | null;
  createdBy: { name: string };
  lines: { id: string; itemName: string; specification: string | null; quantity: number; unit: string | null; rate: number | null; tool: { code: string | null } | null }[];
};

type Line = { key: number; toolId: string; isNew: boolean; itemName: string; specification: string; unit: string; quantity: string; rate: string };
const blankLine = (): Line => ({ key: Math.random(), toolId: '', isNew: false, itemName: '', specification: '', unit: '', quantity: '', rate: '' });
const iso = (d: string | null) => (d ? d.slice(0, 10) : '');

/** Bills / items received — the "Bills submitted to Infra" register. Saving a bill adds its items to stock. */
export function ReceiptsTab({ items, storeUnits, reload }: { items: StoreItem[]; storeUnits: { id: string; name: string }[]; reload: () => Promise<void> }) {
  const [month, setMonth] = useState(thisMonth());
  const [rows, setRows] = useState<Receipt[] | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<{ kind: 'none' } | { kind: 'new' } | { kind: 'edit'; r: Receipt }>({ kind: 'none' });

  const load = async () => {
    const res = await fetch(`/api/store/receipts?month=${month}`);
    const d = await res.json().catch(() => []);
    if (!res.ok) {
      setError(d.error || 'Could not load bills.');
      setRows([]);
      return;
    }
    setRows(d);
  };
  useEffect(() => {
    setRows(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  async function remove(r: Receipt) {
    if (!confirm(`Delete the bill from ${r.supplier}? Its ${r.lines.length} item line(s) will be taken back out of stock.`)) return;
    setError('');
    const res = await fetch(`/api/store/receipts/${r.id}`, { method: 'DELETE' });
    if (!res.ok) setError((await res.json().catch(() => ({}))).error || 'Could not delete.');
    await Promise.all([load(), reload()]);
  }

  const total = (rows ?? []).reduce((s, r) => s + r.amount, 0);
  const year = month.slice(0, 4);

  return (
    <div>
      <div className="store-toolbar">
        <MonthField value={month} onChange={(v) => v && setMonth(v)} />
        <span style={{ flex: 1 }} />
        <a className="btn btn-secondary" href={`/api/store/receipts/export?month=${month}`}>
          Export month (Excel)
        </a>
        <a className="btn btn-secondary" href={`/api/store/receipts/export?year=${year}`}>
          Export {year} (sheet per month)
        </a>
        <button className="btn btn-primary" type="button" onClick={() => setMode(mode.kind === 'new' ? { kind: 'none' } : { kind: 'new' })}>
          {mode.kind === 'new' ? 'Close form' : '+ Record a bill'}
        </button>
      </div>

      {mode.kind === 'new' && (
        <NewReceiptForm
          items={items}
          storeUnits={storeUnits}
          onDone={async (receivedOn) => {
            setMode({ kind: 'none' });
            if (receivedOn.slice(0, 7) !== month) setMonth(receivedOn.slice(0, 7));
            else await load();
            await reload();
          }}
        />
      )}
      {mode.kind === 'edit' && (
        <EditReceiptForm
          r={mode.r}
          onCancel={() => setMode({ kind: 'none' })}
          onDone={async () => {
            setMode({ kind: 'none' });
            await load();
          }}
        />
      )}
      <ErrorCard msg={error} />

      <div className="card" style={{ padding: 0 }}>
        <div className="table-scroll">
          <table className="plan-table">
            <thead>
              <tr>
                <th style={{ width: 44 }}>Sl no</th>
                <th>Received</th>
                <th>Supplier</th>
                <th>Inv &amp; dt</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
                <th>Project/site</th>
                <th>Items</th>
                <th>Remarks</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows === null && (
                <tr>
                  <td colSpan={9}>Loading…</td>
                </tr>
              )}
              {rows?.map((r, i) => (
                <tr key={r.id}>
                  <td>{i + 1}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.receivedOn)}</td>
                  <td>
                    <strong>{r.supplier}</strong>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{[r.invoiceNo, r.invoiceDate ? `dt ${fmtDate(r.invoiceDate)}` : ''].filter(Boolean).join(' ') || <span className="meta">—</span>}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{money(r.amount)}</td>
                  <td>{r.projectSite || <span className="meta">—</span>}</td>
                  <td style={{ maxWidth: 320 }}>
                    {r.lines.length === 0 && <span className="meta">—</span>}
                    {r.lines.map((l) => (
                      <div key={l.id} style={{ fontSize: 12.5 }}>
                        {l.tool?.code && <span className="meta">{l.tool.code} · </span>}
                        {l.itemName}
                        {l.specification ? ` (${l.specification})` : ''} × {qty(l.quantity, l.unit)}
                      </div>
                    ))}
                  </td>
                  <td>{r.remarks || <span className="meta">—</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn btn-secondary" type="button" onClick={() => setMode({ kind: 'edit', r })}>
                      Edit
                    </button>{' '}
                    <button className="btn btn-danger" type="button" onClick={() => remove(r)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {rows?.length === 0 && (
                <tr>
                  <td colSpan={9} className="meta">
                    No bills recorded for this month.
                  </td>
                </tr>
              )}
              {rows && rows.length > 0 && (
                <tr style={{ background: 'var(--green-50)', fontWeight: 700 }}>
                  <td colSpan={4}>Total</td>
                  <td style={{ textAlign: 'right' }}>{money(total)}</td>
                  <td colSpan={4} />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function NewReceiptForm({ items, storeUnits, onDone }: { items: StoreItem[]; storeUnits: { id: string; name: string }[]; onDone: (receivedOn: string) => void }) {
  const today = toLocalISODate(new Date());
  const [h, setH] = useState({ receivedOn: today, supplier: '', invoiceNo: '', invoiceDate: '', projectSite: '', remarks: '', amount: '', orgNodeId: storeUnits[0]?.id ?? '', gstPct: '5', transportCharge: '0', loadingCharge: '0', unloadingCharge: '0' });
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useMemo(() => items.filter((t) => t.active), [items]);
  const byId = useMemo(() => new Map(items.map((t) => [t.id, t])), [items]);
  const setHead = (k: keyof typeof h) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setH((p) => ({ ...p, [k]: e.target.value }));
  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const used = lines.filter((l) => (l.isNew ? l.itemName.trim() : l.toolId));
  const linesTotal = used.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.rate) || 0), 0);
  const gst = (linesTotal * (Number(h.gstPct) || 0)) / 100;
  const billTotal = linesTotal + gst + (Number(h.transportCharge) || 0) + (Number(h.loadingCharge) || 0) + (Number(h.unloadingCharge) || 0);
  const anyNew = used.some((l) => l.isNew);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await fetch('/api/store/receipts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...h,
        amount: h.amount === '' ? null : h.amount,
        lines: used.map((l) => ({
          toolId: l.isNew ? null : l.toolId,
          itemName: l.isNew ? l.itemName : byId.get(l.toolId)?.name ?? l.itemName,
          specification: l.isNew ? l.specification : byId.get(l.toolId)?.specification ?? '',
          unit: l.unit,
          quantity: l.quantity,
          rate: l.rate,
        })),
      }),
    });
    setBusy(false);
    if (!res.ok) {
      setError((await res.json().catch(() => ({}))).error || 'Could not save the bill.');
      return;
    }
    onDone(h.receivedOn);
  }

  return (
    <form className="card" onSubmit={submit}>
      <h3 style={{ marginTop: 0 }}>Record a bill / items received</h3>
      <div className="form-grid">
        <label>
          Received on *
          <DateField value={h.receivedOn} onChange={(v) => v && setH((p) => ({ ...p, receivedOn: v }))} />
        </label>
        <label className="span-2">
          Supplier *
          <input type="text" value={h.supplier} onChange={setHead('supplier')} required placeholder="e.g. Tashi Hardware" />
        </label>
        <label>
          Invoice no.
          <input type="text" value={h.invoiceNo} onChange={setHead('invoiceNo')} />
        </label>
        <label>
          Invoice date
          <DateField value={h.invoiceDate} onChange={(v) => setH((p) => ({ ...p, invoiceDate: v }))} clearable />
        </label>
        <label>
          Project / site
          <input type="text" value={h.projectSite} onChange={setHead('projectSite')} placeholder="e.g. VCSC 2" />
        </label>
        <label className="span-2">
          Remarks
          <input type="text" value={h.remarks} onChange={setHead('remarks')} />
        </label>
      </div>

      <h4 style={{ margin: '18px 0 6px' }}>Items received</h4>
      <div className="table-scroll">
        <table className="plan-table">
          <thead>
            <tr>
              <th style={{ width: 36 }}>Sl</th>
              <th style={{ minWidth: 300 }}>Item</th>
              <th>Qty</th>
              <th>Unit</th>
              <th>Rate</th>
              <th style={{ textAlign: 'right' }}>Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.key}>
                <td>{i + 1}</td>
                <td>
                  {l.isNew ? (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <input type="text" placeholder="New item name" value={l.itemName} onChange={(e) => setLine(l.key, { itemName: e.target.value })} style={{ flex: '1 1 160px' }} />
                      <input type="text" placeholder="Specification" value={l.specification} onChange={(e) => setLine(l.key, { specification: e.target.value })} style={{ flex: '1 1 120px' }} />
                    </div>
                  ) : (
                    <Combobox<StoreItem>
                      sections={sectionsByStore(active)}
                      value={l.toolId}
                      onSelect={(id) => {
                        const t = byId.get(id);
                        setLine(l.key, { toolId: id, unit: t?.unit ?? l.unit, rate: t?.rate != null ? String(t.rate) : l.rate });
                      }}
                      getLabel={itemDisplay}
                      getSearchText={(t) => `${t.code ?? ''} ${t.name} ${t.specification ?? ''}`}
                      placeholder="Search item by code or name…"
                      emptyText="Not in Master Data — use “new item”"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setLine(l.key, { isNew: !l.isNew, toolId: '', itemName: '', specification: '' })}
                    style={{ background: 'none', border: 'none', padding: 0, marginTop: 4, color: 'var(--text-muted)', textDecoration: 'underline', cursor: 'pointer', fontSize: 12 }}
                  >
                    {l.isNew ? 'Pick an existing item instead' : 'New item (not in Master Data)'}
                  </button>
                </td>
                <td>
                  <input type="number" min={0} step="any" value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} style={{ width: 80 }} />
                </td>
                <td>
                  <input type="text" value={l.unit} onChange={(e) => setLine(l.key, { unit: e.target.value })} style={{ width: 70 }} />
                </td>
                <td>
                  <input type="number" min={0} step="any" value={l.rate} onChange={(e) => setLine(l.key, { rate: e.target.value })} style={{ width: 90 }} />
                </td>
                <td style={{ textAlign: 'right' }}>{money((Number(l.quantity) || 0) * (Number(l.rate) || 0))}</td>
                <td>
                  <button type="button" className="btn btn-secondary" onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : [blankLine()]))} title="Remove line">
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className="btn btn-secondary" style={{ marginTop: 8 }} onClick={() => setLines((ls) => [...ls, blankLine()])}>
        + Add line
      </button>

      <div className="form-grid" style={{ marginTop: 14 }}>
        <label>
          Bhutan GST (%)
          <input type="number" min={0} step="any" value={h.gstPct} onChange={setHead('gstPct')} />
        </label>
        <label>
          Transportation (Nu.)
          <input type="number" min={0} step="any" value={h.transportCharge} onChange={setHead('transportCharge')} />
        </label>
        <label>
          Loading (Nu.)
          <input type="number" min={0} step="any" value={h.loadingCharge} onChange={setHead('loadingCharge')} />
        </label>
        <label>
          Unloading (Nu.)
          <input type="number" min={0} step="any" value={h.unloadingCharge} onChange={setHead('unloadingCharge')} />
        </label>
        {anyNew && (
          <label>
            Store for new items *
            <select value={h.orgNodeId} onChange={setHead('orgNodeId')}>
              <option value="">Choose store…</option>
              {storeUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Bill amount (Nu.)
          <input type="number" min={0} step="any" value={h.amount} onChange={setHead('amount')} placeholder={billTotal ? `${money(billTotal)} (items, GST & charges)` : 'Amount on the bill'} />
        </label>
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 14 }}>
        <button className="btn btn-primary" type="submit" disabled={busy || !h.supplier.trim() || (anyNew && !h.orgNodeId) || used.some((l) => !(Number(l.quantity) > 0))}>
          {busy ? 'Saving…' : used.length ? `Save bill & add ${used.length} item${used.length === 1 ? '' : 's'} to stock` : 'Save bill'}
        </button>
        {used.some((l) => !(Number(l.quantity) > 0)) && <span className="meta">Every item line needs a quantity.</span>}
      </div>
      <div style={{ marginTop: 10 }}>
        <ErrorCard msg={error} />
      </div>
    </form>
  );
}

function EditReceiptForm({ r, onCancel, onDone }: { r: Receipt; onCancel: () => void; onDone: () => void }) {
  const [h, setH] = useState({
    receivedOn: iso(r.receivedOn),
    supplier: r.supplier,
    invoiceNo: r.invoiceNo ?? '',
    invoiceDate: iso(r.invoiceDate),
    projectSite: r.projectSite ?? '',
    remarks: r.remarks ?? '',
    amount: String(r.amount),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof typeof h) => (e: React.ChangeEvent<HTMLInputElement>) => setH((p) => ({ ...p, [k]: e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await fetch(`/api/store/receipts/${r.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(h) });
    setBusy(false);
    if (!res.ok) {
      setError((await res.json().catch(() => ({}))).error || 'Could not save.');
      return;
    }
    onDone();
  }

  return (
    <form className="card" onSubmit={save}>
      <h3 style={{ marginTop: 0 }}>Edit bill — {r.supplier}</h3>
      <div className="form-grid">
        <label>
          Received on
          <DateField value={h.receivedOn} onChange={(v) => v && setH((p) => ({ ...p, receivedOn: v }))} />
        </label>
        <label className="span-2">
          Supplier
          <input type="text" value={h.supplier} onChange={set('supplier')} required />
        </label>
        <label>
          Invoice no.
          <input type="text" value={h.invoiceNo} onChange={set('invoiceNo')} />
        </label>
        <label>
          Invoice date
          <DateField value={h.invoiceDate} onChange={(v) => setH((p) => ({ ...p, invoiceDate: v }))} clearable />
        </label>
        <label>
          Amount (Nu.)
          <input type="number" min={0} step="any" value={h.amount} onChange={set('amount')} />
        </label>
        <label>
          Project / site
          <input type="text" value={h.projectSite} onChange={set('projectSite')} />
        </label>
        <label className="span-2">
          Remarks
          <input type="text" value={h.remarks} onChange={set('remarks')} />
        </label>
      </div>
      <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
        <button className="btn btn-primary" type="submit" disabled={busy || !h.supplier.trim()}>
          {busy ? 'Saving…' : 'Save changes'}
        </button>
        <button className="btn btn-secondary" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <div style={{ marginTop: 10 }}>
        <ErrorCard msg={error} />
      </div>
    </form>
  );
}
