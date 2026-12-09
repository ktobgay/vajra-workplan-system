'use client';

import { useEffect, useMemo, useState } from 'react';
import { DateField } from '@/components/DateField';
import { Combobox } from '@/components/Combobox';
import { toLocalISODate } from '@/lib/format';
import { availableOf, itemDisplay, stockLevel } from '@/lib/storeStock';
import { ErrorCard, StockBadge, qty, sectionsByStore, type StoreItem } from './shared';

type CartLine = { key: number; toolId: string; quantity: string };
type IssueOptions = {
  hasDistribution: boolean;
  onRoster: { groupId: string; site: string; orgNodeId: string }[];
  projects: { name: string; sites: string[] }[];
  units: { id: string; name: string; depth: number }[];
};

/**
 * Issue materials nobody requisitioned in Work Distribution: pick the day and
 * the site/unit, narrow to a store, search by code or name, build a list and
 * issue it in one go. Each line is booked against that group as already issued.
 */
export function IssueTab({ items, reload }: { items: StoreItem[]; reload: () => Promise<void> }) {
  const [date, setDate] = useState(toLocalISODate(new Date()));
  const [opts, setOpts] = useState<IssueOptions | null>(null);
  const [site, setSite] = useState('');
  const [unitId, setUnitId] = useState('');
  const [store, setStore] = useState('');
  const [pick, setPick] = useState('');
  const [pickQty, setPickQty] = useState('1');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    setOpts(null);
    fetch(`/api/tool-checkouts?issueOptions=${date}`)
      .then((r) => r.json())
      .then((d) => setOpts(d && Array.isArray(d.units) ? d : null));
  }, [date]);

  // Every site: those on this day's Work Distribution first, then each project's sites.
  const norm = (v: string) => v.trim().toLowerCase();
  const siteSections = useMemo(() => {
    if (!opts) return [];
    const today = [...new Set(opts.onRoster.map((g) => g.site).filter(Boolean))];
    const seen = new Set(today.map(norm));
    const sections = [{ label: 'On this day’s Work Distribution', options: today.map((n) => ({ id: n })) }];
    for (const p of opts.projects) {
      const rest = p.sites.filter((n) => !seen.has(norm(n)));
      rest.forEach((n) => seen.add(norm(n)));
      if (rest.length) sections.push({ label: p.name, options: rest.map((n) => ({ id: n })) });
    }
    return sections.filter((s) => s.options.length);
  }, [opts]);
  // Units already working at the chosen site that day come first.
  const unitsHere = useMemo(
    () => new Set((opts?.onRoster ?? []).filter((g) => site && norm(g.site) === norm(site)).map((g) => g.orgNodeId)),
    [opts, site]
  );
  useEffect(() => {
    if (unitsHere.size === 1) setUnitId([...unitsHere][0]);
  }, [unitsHere]);

  const active = useMemo(() => items.filter((t) => t.active), [items]);
  const stores = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of active) m.set(t.orgNodeId ?? '__shared', t.orgNode?.name ?? 'Shared (all stores)');
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [active]);
  const pickable = useMemo(() => active.filter((t) => !store || (t.orgNodeId ?? '__shared') === store), [active, store]);
  const byId = useMemo(() => new Map(items.map((t) => [t.id, t])), [items]);

  function add() {
    if (!pick || !(Number(pickQty) > 0)) return;
    setDone('');
    setCart((c) => {
      const ex = c.find((l) => l.toolId === pick);
      if (ex) return c.map((l) => (l === ex ? { ...l, quantity: String(Number(l.quantity) + Number(pickQty)) } : l));
      return [...c, { key: Date.now(), toolId: pick, quantity: pickQty }];
    });
    setPick('');
    setPickQty('1');
  }

  async function issueAll() {
    setBusy(true);
    setError('');
    setDone('');
    const failed: CartLine[] = [];
    const errors: string[] = [];
    for (const l of cart) {
      const res = await fetch('/api/tool-checkouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, site, orgNodeId: unitId, toolId: l.toolId, quantity: Number(l.quantity) }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        failed.push(l);
        errors.push(`${byId.get(l.toolId)?.name ?? 'Item'}: ${d.error || 'could not issue'}`);
      }
    }
    setBusy(false);
    const ok = cart.length - failed.length;
    setCart(failed);
    if (errors.length) setError(errors.join(' · '));
    if (ok > 0) setDone(`${ok} item${ok === 1 ? '' : 's'} issued.`);
    await reload();
  }

  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Issue without a requisition</h3>
      <div className="form-grid" style={{ marginBottom: 14 }}>
        <label>
          Work date
          <DateField value={date} onChange={(v) => v && setDate(v)} />
        </label>
        <label className="span-2">
          Issue to — site
          <Combobox<{ id: string }>
            sections={siteSections}
            value={site}
            onSelect={(id) => {
              setSite(id);
              setUnitId('');
            }}
            getLabel={(o) => o.id}
            getSearchText={(o) => o.id}
            placeholder={opts ? 'Search any site…' : 'Loading sites…'}
            emptyText="No site matches"
          />
        </label>
        <label>
          Unit
          <select value={unitId} onChange={(e) => setUnitId(e.target.value)}>
            <option value="">Choose unit…</option>
            {unitsHere.size > 0 && (
              <optgroup label="Working at this site that day">
                {(opts?.units ?? [])
                  .filter((u) => unitsHere.has(u.id))
                  .map((u) => (
                    <option key={`h-${u.id}`} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </optgroup>
            )}
            <optgroup label="All units">
              {(opts?.units ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {'  '.repeat(u.depth)}
                  {u.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label>
          Store
          <select
            value={store}
            onChange={(e) => {
              setStore(e.target.value);
              setPick('');
            }}
          >
            <option value="">All stores</option>
            {stores.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <Combobox<StoreItem>
          sections={store ? [{ label: '', options: pickable }] : sectionsByStore(pickable)}
          value={pick}
          onSelect={setPick}
          getLabel={(t) => `${itemDisplay(t)}${t.quantity != null ? `  (${qty(availableOf(t), t.unit)} available)` : ''}`}
          getSearchText={(t) => `${t.code ?? ''} ${t.name} ${t.specification ?? ''}`}
          placeholder="Search by code or name…"
          emptyText="No matching item"
        />
        <input type="number" min={1} value={pickQty} onChange={(e) => setPickQty(e.target.value)} style={{ width: 80 }} aria-label="Quantity" />
        <button className="btn btn-secondary" type="button" disabled={!pick || !(Number(pickQty) > 0)} onClick={add}>
          + Add to list
        </button>
      </div>

      {cart.length > 0 && (
        <div className="table-scroll" style={{ marginTop: 14 }}>
          <table className="plan-table">
            <thead>
              <tr>
                <th style={{ width: 40 }}>Sl</th>
                <th>Code</th>
                <th>Item</th>
                <th>Store</th>
                <th>Available</th>
                <th>Qty to issue</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {cart.map((l, i) => {
                const t = byId.get(l.toolId);
                if (!t) return null;
                const avail = availableOf(t);
                const short = avail != null && Number(l.quantity) > avail;
                return (
                  <tr key={l.key}>
                    <td>{i + 1}</td>
                    <td className="meta">{t.code ?? '—'}</td>
                    <td>
                      {t.name}
                      {t.specification && <div className="meta">{t.specification}</div>}
                    </td>
                    <td className="meta">{t.orgNode?.name ?? 'Shared'}</td>
                    <td>
                      {avail == null ? <span className="meta">Not tracked</span> : qty(avail, t.unit)} {avail != null && <StockBadge level={stockLevel(t)} />}
                    </td>
                    <td>
                      <input
                        type="number"
                        min={1}
                        value={l.quantity}
                        onChange={(e) => setCart((c) => c.map((x) => (x.key === l.key ? { ...x, quantity: e.target.value } : x)))}
                        style={{ width: 80, borderColor: short ? 'var(--danger)' : undefined }}
                      />{' '}
                      {t.unit}
                    </td>
                    <td>
                      <button type="button" className="btn btn-secondary" onClick={() => setCart((c) => c.filter((x) => x.key !== l.key))} title="Remove">
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 14, flexWrap: 'wrap' }}>
        <button
          className="btn btn-primary"
          type="button"
          disabled={busy || !site || !unitId || !opts?.hasDistribution || cart.length === 0 || cart.some((l) => !(Number(l.quantity) > 0))}
          onClick={issueAll}
        >
          {busy ? 'Issuing…' : `Issue ${cart.length || ''} item${cart.length === 1 ? '' : 's'}`}
        </button>
        {opts && !opts.hasDistribution && <span className="meta" style={{ color: 'var(--danger)' }}>There is no Work Distribution for this date yet.</span>}
        {opts?.hasDistribution && (!site || !unitId) && cart.length > 0 && <span className="meta">Choose the site and unit first.</span>}
        {site && unitId && !opts?.onRoster.some((g) => g.orgNodeId === unitId && norm(g.site) === norm(site)) && (
          <span className="meta">This site/unit isn’t on that day’s Work Distribution — it will be added there for these materials.</span>
        )}
        {done && <span style={{ color: 'var(--color-primary-green)', fontWeight: 600 }}>{done}</span>}
      </div>
      <div style={{ marginTop: 10 }}>
        <ErrorCard msg={error} />
      </div>
    </div>
  );
}
