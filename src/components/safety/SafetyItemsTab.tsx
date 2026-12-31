'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Chips, DeleteButton, ErrorCard, money, qty, StockBadge } from '@/components/store/shared';
import { DownloadButtons } from './shared';
import { ALL_SIZES, amountOf, matchItems, SIZE_GROUPS, UNITS, type SafetyItemRow, type SafetyStoreData } from '@/lib/safetyStoreTypes';

const EMPTY = { description: '', size: '', openingQty: '', unit: '', rate: '', minStock: '', remarks: '' };
type Filter = 'ALL' | 'OUT' | 'LOW';
const right = { textAlign: 'right' as const, whiteSpace: 'nowrap' as const };

/** Size drop-down. "Other" lets a size that isn't listed be typed. */
function SizeSelect({ value, onChange, width = 150 }: { value: string; onChange: (v: string) => void; width?: number }) {
  const [other, setOther] = useState(false);
  if (other)
    return (
      <input
        autoFocus
        aria-label="Other size"
        placeholder="Type the size"
        defaultValue={value}
        style={{ width }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        onBlur={(e) => {
          setOther(false);
          if (e.target.value.trim() !== value) onChange(e.target.value.trim());
        }}
      />
    );
  return (
    <select aria-label="Size" value={value} onChange={(e) => (e.target.value === '__other' ? setOther(true) : onChange(e.target.value))} style={{ width }}>
      <option value="">No size</option>
      {value && !ALL_SIZES.includes(value) && <option value={value}>{value}</option>}
      {SIZE_GROUPS.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.sizes.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </optgroup>
      ))}
      <option value="__other">Other…</option>
    </select>
  );
}

/** Saves when you leave the field. */
function Field({ label, value, type = 'text', width, list, onSave }: { label: string; value: string | number | null; type?: 'text' | 'number'; width: number; list?: string; onSave: (v: string) => void }) {
  const was = value == null ? '' : String(value);
  return (
    <input
      aria-label={label}
      type={type}
      list={list}
      min={type === 'number' ? 0 : undefined}
      step={type === 'number' ? 'any' : undefined}
      defaultValue={was}
      placeholder="—"
      style={{ width }}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      onBlur={(e) => e.target.value.trim() !== was && onSave(e.target.value.trim())}
    />
  );
}

/** Master Data → Safety Store: the PPE items, their minimum levels and stock alerts. */
export default function SafetyItemsTab() {
  const [data, setData] = useState<Pick<SafetyStoreData, 'items' | 'oldItems'> | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');
  const [version, setVersion] = useState(0); // redraws the fields after each save, so a refused value goes back

  const load = useCallback(async () => {
    const res = await fetch('/api/safety-store', { cache: 'no-store' }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    if (!res?.ok) return setError(d?.error || 'Could not load the Safety Store.');
    setData(d);
    setVersion((v) => v + 1);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function send(url: string, method: string, body?: object) {
    setBusy(true);
    setError('');
    setNote('');
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    if (!res?.ok) setError(d?.error || 'Could not save. Check the internet and try again.');
    await load();
    setBusy(false);
    window.dispatchEvent(new Event('safety-store-changed'));
    return res?.ok ? d : null;
  }
  const save = (i: SafetyItemRow, body: object) => send(`/api/safety-store/items/${i.id}`, 'PATCH', body);

  if (!data) return error ? <ErrorCard msg={error} /> : <p>Loading…</p>;
  const active = data.items.filter((i) => i.active);
  const out = active.filter((i) => i.level === 'OUT');
  const low = active.filter((i) => i.level === 'LOW');
  const shown = matchItems(data.items, filter, search);
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div>
      {data.oldItems > 0 && (
        <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: '1 1 280px' }}>
            {data.oldItems} item{data.oldItems === 1 ? ' is' : 's are'} still in the old Safety Store under Store &amp; Procurement. What is on hand there becomes the opening qty here.
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={async () => {
              const d = await send('/api/safety-store', 'POST');
              if (d) setNote(`Brought over ${d.brought} item${d.brought === 1 ? '' : 's'}. Check their sizes, rates and minimum levels.`);
            }}
          >
            Bring them over
          </button>
        </div>
      )}
      {(out.length > 0 || low.length > 0) && (
        <div className="store-alert-strip">
          {out.length > 0 && (
            <button type="button" className="store-alert" style={{ borderColor: '#e8b4b4' }} onClick={() => setFilter('OUT')}>
              <strong style={{ color: '#8e1b1b' }}>{out.length}</strong>
              <span>Out of stock</span>
            </button>
          )}
          {low.length > 0 && (
            <button type="button" className="store-alert" style={{ borderColor: '#f0cf9a' }} onClick={() => setFilter('LOW')}>
              <strong style={{ color: '#8a4b00' }}>{low.length}</strong>
              <span>At or below minimum level</span>
            </button>
          )}
        </div>
      )}
      <ErrorCard msg={error} />

      <div className="card">
        <form
          className="bullet-input-row"
          style={{ marginBottom: 14, flexWrap: 'wrap' }}
          onSubmit={async (e) => {
            e.preventDefault();
            const d = await send('/api/safety-store/items', 'POST', form);
            if (!d) return;
            setNote(`Added ${d.item.description}${d.item.size ? ` (${d.item.size})` : ''}.`);
            // Description, unit, rate and remarks stay, ready for the next size.
            setForm((f) => ({ ...f, size: '', openingQty: '' }));
          }}
        >
          <input aria-label="Description" placeholder="Description" value={form.description} onChange={set('description')} style={{ flex: '1 1 180px' }} />
          <SizeSelect value={form.size} onChange={(size) => setForm((f) => ({ ...f, size }))} />
          <input aria-label="Qty" type="number" min={0} step="any" placeholder="Qty" value={form.openingQty} onChange={set('openingQty')} style={{ flex: '1 0 90px', width: 90 }} />
          <input aria-label="Unit" list="safety-units" maxLength={20} placeholder="Unit" value={form.unit} onChange={set('unit')} style={{ flex: '1 0 90px', width: 90 }} />
          <datalist id="safety-units">
            {UNITS.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
          <input aria-label="Rate" type="number" min={0} step="any" placeholder="Rate" value={form.rate} onChange={set('rate')} style={{ flex: '1 0 100px', width: 100 }} />
          <input aria-label="Min. level" type="number" min={0} step="any" placeholder="Min. level" title="Alert when the balance falls to this level" value={form.minStock} onChange={set('minStock')} style={{ flex: '1 0 110px', width: 110 }} />
          <input aria-label="Remarks" placeholder="Remarks" value={form.remarks} onChange={set('remarks')} style={{ flex: '1 1 160px' }} />
          <button type="submit" className="btn btn-primary" disabled={busy || !form.description.trim()}>
            Add item
          </button>
        </form>
        {note && (
          <p role="status" style={{ color: 'var(--color-primary-green)', fontWeight: 600, marginTop: 0 }}>
            {note}
          </p>
        )}
        <div className="store-toolbar">
          <Chips<Filter>
            value={filter}
            onChange={setFilter}
            options={[
              { key: 'ALL', label: 'All items', count: data.items.length },
              { key: 'OUT', label: 'Out of stock', count: out.length },
              { key: 'LOW', label: 'Low stock', count: low.length },
            ]}
          />
          <input type="search" aria-label="Search items" placeholder="Search items…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Link href="/safety-store?tab=receive" className="btn btn-secondary">
            Receive or issue PPE
          </Link>
          <DownloadButtons params={{ what: 'items', level: filter, q: search }} disabled={shown.length === 0} />
        </div>
        <div className="table-scroll">
          <table className="plan-table">
            <thead>
              <tr>
                <th>Description</th>
                <th>Size</th>
                <th title="What was there before anything was received or issued here">Opening qty</th>
                <th>Unit</th>
                <th style={right} title="Opening qty + received - issued">In store</th>
                <th title="Alert when the balance falls to this level">Min. level</th>
                <th>Status</th>
                <th>Rate</th>
                <th style={right}>Amount</th>
                <th>Remarks</th>
                <th></th>
              </tr>
            </thead>
            <tbody key={version}>
              {shown.map((i) => (
                <tr key={i.id} style={{ opacity: i.active ? 1 : 0.55 }}>
                  <td>
                    <Field label="Description" value={i.description} width={190} onSave={(description) => save(i, { description })} />
                  </td>
                  <td>
                    <SizeSelect value={i.size} width={120} onChange={(size) => save(i, { size })} />
                  </td>
                  <td>
                    <Field label="Opening qty" type="number" value={i.openingQty} width={80} onSave={(openingQty) => save(i, { openingQty })} />
                  </td>
                  <td>
                    <Field label="Unit" value={i.unit} width={100} list="safety-units" onSave={(unit) => save(i, { unit })} />
                  </td>
                  <td style={{ ...right, fontWeight: 700 }}>{qty(i.balance)}</td>
                  <td>
                    <Field label="Min. level" type="number" value={i.minStock} width={80} onSave={(minStock) => save(i, { minStock })} />
                  </td>
                  <td>{i.active ? <StockBadge level={i.level} /> : <span className="meta">Not in use</span>}</td>
                  <td>
                    <Field label="Rate" type="number" value={i.rate} width={95} onSave={(rate) => save(i, { rate })} />
                  </td>
                  <td style={right}>{money(amountOf(i.balance, i.rate))}</td>
                  <td>
                    <Field label="Remarks" value={i.remarks} width={160} onSave={(remarks) => save(i, { remarks })} />
                  </td>
                  <td>
                    {i.received === 0 && i.issued === 0 && i.active ? (
                      <DeleteButton
                        title={`Delete ${i.description}`}
                        onClick={() => confirm(`Delete ${i.description}${i.size ? ` (${i.size})` : ''} from the Safety Store?`) && send(`/api/safety-store/items/${i.id}`, 'DELETE')}
                      />
                    ) : (
                      <button type="button" className="icon-btn" title={i.active ? 'Stop using this item' : 'Use this item again'} aria-label={i.active ? 'Stop using this item' : 'Use this item again'} onClick={() => save(i, { active: !i.active })}>
                        {i.active ? '⏸' : '▶'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={11} className="meta">
                    {data.items.length === 0 ? 'No items yet. Add the first one above.' : 'No items match.'}
                  </td>
                </tr>
              )}
              {shown.length > 0 && (
                <tr>
                  <td colSpan={8} style={{ ...right, fontWeight: 700 }}>
                    Total
                  </td>
                  <td style={{ ...right, fontWeight: 700 }}>{money(shown.reduce((n, i) => n + amountOf(i.balance, i.rate), 0))}</td>
                  <td colSpan={2}></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
