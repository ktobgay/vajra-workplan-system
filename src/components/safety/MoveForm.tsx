'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { Combobox } from '@/components/Combobox';
import { DateField } from '@/components/DateField';
import { DeleteButton, ErrorCard, money } from '@/components/store/shared';
import { toLocalISODate } from '@/lib/format';
import { amountOf, PERSON_GROUP, sizeLabel, type PersonKind, type SafetyItemRow, type SafetyPerson } from '@/lib/safetyStoreTypes';

type Line = { key: number; description: string; itemId: string; quantity: string; rate: string; remarks: string };
let nextKey = 1;
const blank = (): Line => ({ key: nextKey++, description: '', itemId: '', quantity: '1', rate: '', remarks: '' });

/** The PPE format: date, description, size, qty, rate, amount and remarks. Issue fills rate and remarks from the store. */
export default function MoveForm({ kind, items, people = [], onSaved }: { kind: 'ISSUE' | 'RECEIVE'; items: SafetyItemRow[]; people?: SafetyPerson[]; onSaved: () => Promise<void> }) {
  const issue = kind === 'ISSUE';
  const [date, setDate] = useState(() => toLocalISODate(new Date()));
  const [picked, setPicked] = useState<string[]>([]);
  const [lines, setLines] = useState<Line[]>(() => [blank()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const active = useMemo(() => items.filter((i) => i.active), [items]);
  const byId = useMemo(() => new Map(active.map((i) => [i.id, i])), [active]);
  const descriptions = useMemo(() => [...new Set(active.map((i) => i.description))], [active]);
  const sections = useMemo(
    () => (Object.keys(PERSON_GROUP) as PersonKind[]).map((k) => ({ label: PERSON_GROUP[k], options: people.filter((p) => p.current && p.kind === k) })),
    [people]
  );
  const chosen = picked.map((id) => people.find((p) => p.id === id)).filter((p): p is SafetyPerson => !!p);

  const change = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pickItem = (id: string): Partial<Line> => {
    const item = byId.get(id);
    return { itemId: id, rate: item ? String(item.rate) : '', remarks: issue ? item?.remarks ?? '' : '' };
  };
  const pickDescription = (key: number, description: string) => {
    const sizes = active.filter((i) => i.description === description);
    change(key, { description, ...pickItem(sizes.length === 1 && (!issue || sizes[0].balance > 0) ? sizes[0].id : '') });
  };
  const times = issue ? Math.max(1, picked.length) : 1;
  const total = lines.reduce((n, l) => n + amountOf(Number(l.quantity) || 0, Number(l.rate) || 0), 0) * times;
  // What these lines would take of an item, for everyone picked.
  const needed = (itemId: string) => lines.filter((l) => l.itemId === itemId).reduce((n, l) => n + (Number(l.quantity) || 0), 0) * times;

  async function save() {
    setBusy(true);
    setError('');
    setDone('');
    const res = await fetch('/api/safety-store/movements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, date, people: picked, lines: lines.map(({ itemId, quantity, rate, remarks }) => ({ itemId, quantity, rate, remarks })) }),
    }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) return setError(d?.error || 'Could not save. Check the internet and try again.');
    setDone(issue ? `Issued to ${chosen.length === 1 ? chosen[0].name : `${chosen.length} people`}.` : 'Received into the Safety Store.');
    setPicked([]);
    setLines([blank()]);
    await onSaved();
  }

  if (active.length === 0)
    return (
      <div className="card">
        <p style={{ margin: 0 }}>
          The Safety Store has no items yet. <Link href="/master-data?tab=safety">Add them in Master Data</Link> first.
        </p>
      </div>
    );

  return (
    <div className="card">
      <div className="form-grid" style={{ marginBottom: 14 }}>
        <div className="field" style={{ margin: 0 }}>
          <label>Date</label>
          <DateField value={date} onChange={setDate} />
        </div>
        {issue && (
          <div className="field span-2" style={{ margin: 0 }}>
            <label>Issue to (one person or several)</label>
            <Combobox<SafetyPerson>
              sections={sections}
              value=""
              onSelect={() => {}}
              selectedIds={picked}
              onToggle={(id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))}
              getLabel={(p) => [p.name, p.eid, p.detail].filter(Boolean).join(' · ')}
              getSearchText={(p) => `${p.name} ${p.eid ?? ''} ${p.detail}`}
              placeholder="Search management, workers or drivers…"
              emptyText="Nobody matches that search."
            />
          </div>
        )}
      </div>
      {chosen.length > 0 && (
        <div className="chip-row" style={{ marginBottom: 14 }}>
          {chosen.map((p) => (
            <button key={p.id} type="button" className="chip chip-active" title="Remove" aria-label={`Remove ${p.name}`} onClick={() => setPicked((x) => x.filter((id) => id !== p.id))}>
              {p.name} ×
            </button>
          ))}
        </div>
      )}

      <div className="table-scroll">
        <table className="plan-table">
          <thead>
            <tr>
              <th>Description</th>
              <th>Size</th>
              <th>Qty{issue && picked.length > 1 ? ' each' : ''}</th>
              <th>Rate (Nu.)</th>
              <th style={{ textAlign: 'right' }}>Amount (Nu.)</th>
              <th>Remarks</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const item = byId.get(l.itemId);
              const short = issue && !!item && needed(item.id) > item.balance;
              return (
                <tr key={l.key}>
                  <td>
                    <select aria-label="Description" value={l.description} onChange={(e) => pickDescription(l.key, e.target.value)} style={{ width: 210 }}>
                      <option value="">Pick an item…</option>
                      {descriptions.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select aria-label="Size" value={l.itemId} disabled={!l.description} onChange={(e) => change(l.key, pickItem(e.target.value))} style={{ width: 170 }}>
                      <option value="">Pick a size…</option>
                      {active
                        .filter((i) => i.description === l.description)
                        .map((i) => (
                          <option key={i.id} value={i.id} disabled={issue && i.balance <= 0}>
                            {sizeLabel(i.size)} ({i.balance > 0 ? `${i.balance} left` : 'out of stock'})
                          </option>
                        ))}
                    </select>
                  </td>
                  <td>
                    <input aria-label="Qty" type="number" min={1} step={1} value={l.quantity} onChange={(e) => change(l.key, { quantity: e.target.value })} style={{ width: 80 }} />
                    {short && (
                      <div className="meta" style={{ color: 'var(--danger)' }}>
                        Only {item.balance} left
                      </div>
                    )}
                  </td>
                  <td>
                    {issue ? (
                      money(item?.rate)
                    ) : (
                      <input aria-label="Rate" type="number" min={0} step="any" value={l.rate} onChange={(e) => change(l.key, { rate: e.target.value })} style={{ width: 100 }} />
                    )}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{item ? money(amountOf(Number(l.quantity) || 0, Number(l.rate) || 0)) : '—'}</td>
                  <td>
                    <input aria-label="Remarks" value={l.remarks} placeholder={issue ? '' : 'Bill no., supplier…'} onChange={(e) => change(l.key, { remarks: e.target.value })} style={{ width: 200 }} />
                  </td>
                  <td>{lines.length > 1 && <DeleteButton title="Remove this line" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} />}</td>
                </tr>
              );
            })}
            <tr>
              <td colSpan={4} style={{ textAlign: 'right', fontWeight: 700 }}>
                Total{issue && picked.length > 1 ? ` for ${picked.length} people` : ''}
              </td>
              <td style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{money(total)}</td>
              <td colSpan={2}></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '12px 0 0' }}>
        <button type="button" className="btn btn-secondary" onClick={() => setLines((ls) => [...ls, blank()])}>
          <Plus size={15} /> Add item
        </button>
        <button type="button" className="btn btn-primary" disabled={busy || lines.some((l) => !l.itemId) || (issue && picked.length === 0)} onClick={save}>
          {busy ? 'Saving…' : issue ? 'Issue PPE' : 'Receive into store'}
        </button>
        {done && (
          <span role="status" style={{ color: 'var(--color-primary-green)', fontWeight: 600 }}>
            {done}
          </span>
        )}
      </div>
      {error && <div style={{ marginTop: 12 }}><ErrorCard msg={error} /></div>}
    </div>
  );
}
