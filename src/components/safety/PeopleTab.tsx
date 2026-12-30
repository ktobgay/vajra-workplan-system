'use client';

import { Fragment, useMemo, useState } from 'react';
import { DateField } from '@/components/DateField';
import { Chips, fmtDate, money, qty } from '@/components/store/shared';
import { DownloadButtons, EntryTable } from './shared';
import { PERSON_GROUP, personTotals, type PersonKind, type SafetyMovementRow, type SafetyPerson } from '@/lib/safetyStoreTypes';

const right = { textAlign: 'right' as const, whiteSpace: 'nowrap' as const };

/** How many PPE each person was issued and what it cost, with their own record. */
export default function PeopleTab({ people, movements, onDelete }: { people: SafetyPerson[]; movements: SafetyMovementRow[]; onDelete: (m: SafetyMovementRow) => void }) {
  const [kind, setKind] = useState<PersonKind | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [everyone, setEveryone] = useState(false);
  const [open, setOpen] = useState('');

  const totals = useMemo(() => personTotals(people, movements, from, to), [people, movements, from, to]);
  const q = search.trim().toLowerCase();
  const listed = totals.filter((p) => (everyone || p.quantity > 0) && (!q || `${p.name} ${p.eid ?? ''} ${p.detail}`.toLowerCase().includes(q)));
  const shown = listed.filter((p) => kind === 'ALL' || p.kind === kind);
  const period = { ...(from ? { from } : {}), ...(to ? { to } : {}) };

  return (
    <div>
      <div className="store-toolbar">
        <Chips<PersonKind | 'ALL'>
          value={kind}
          onChange={setKind}
          options={[
            { key: 'ALL', label: 'Everyone', count: listed.length },
            ...(Object.keys(PERSON_GROUP) as PersonKind[]).map((k) => ({ key: k, label: PERSON_GROUP[k], count: listed.filter((p) => p.kind === k).length })),
          ]}
        />
        <input type="search" aria-label="Search people" placeholder="Search name or EID…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <DateField value={from} onChange={setFrom} max={to || undefined} placeholder="From date" clearable />
        <DateField value={to} onChange={setTo} min={from || undefined} placeholder="To date" clearable />
        <label className="meta" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} /> Show people with no PPE
        </label>
        <DownloadButtons params={{ what: 'people', ...(kind === 'ALL' ? {} : { kind }), ...period }} />
      </div>
      <div className="card" style={{ padding: 0 }}>
        <div className="table-scroll">
          <table className="plan-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>EID</th>
                <th>Group</th>
                <th>Designation / Vehicle</th>
                <th style={right}>PPE issued</th>
                <th style={right}>Total amount (Nu.)</th>
                <th>Last issued</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <Fragment key={p.id}>
                  <tr>
                    <td>
                      {p.name}
                      {!p.current && <div className="meta">No longer on the list</div>}
                    </td>
                    <td>{p.eid || '—'}</td>
                    <td>{PERSON_GROUP[p.kind]}</td>
                    <td>{p.detail || '—'}</td>
                    <td style={{ ...right, fontWeight: 700 }}>{qty(p.quantity)}</td>
                    <td style={{ ...right, fontWeight: 700 }}>{money(p.amount)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{p.last ? fmtDate(p.last) : '—'}</td>
                    <td>
                      <button type="button" className="btn btn-secondary" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? '' : p.id)}>
                        {open === p.id ? 'Close' : 'Details'}
                      </button>
                    </td>
                  </tr>
                  {open === p.id && (
                    <tr>
                      <td colSpan={8} style={{ background: 'var(--bg-subtle)' }}>
                        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', margin: '6px 0 8px' }}>
                          <strong>PPE issued to {p.name}</strong>
                          <DownloadButtons params={{ what: 'person', person: p.id, ...period }} />
                        </div>
                        <EntryTable
                          rows={movements.filter((m) => m.kind === 'ISSUE' && m.personKey === p.id && (!from || m.date >= from) && (!to || m.date <= to))}
                          empty="No PPE issued."
                          onDelete={onDelete}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {shown.length > 0 && (
                <tr>
                  <td colSpan={4} style={{ ...right, fontWeight: 700 }}>
                    Total
                  </td>
                  <td style={{ ...right, fontWeight: 700 }}>{qty(shown.reduce((n, p) => n + p.quantity, 0))}</td>
                  <td style={{ ...right, fontWeight: 700 }}>{money(shown.reduce((n, p) => n + p.amount, 0))}</td>
                  <td colSpan={2}></td>
                </tr>
              )}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={8} className="meta">
                    {q || from || to ? 'Nobody matches.' : 'No PPE has been issued yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
