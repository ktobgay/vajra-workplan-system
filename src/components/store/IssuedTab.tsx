'use client';

import { Fragment, useEffect, useState } from 'react';
import { MonthField } from '@/components/DateField';
import type { IssuedDay } from '@/lib/storeRegisters';
import { DeleteButton, ErrorCard, deleteRequisitionLines, fmtLongDate, money, qty, thisMonth } from './shared';

/** Date-wise register of materials issued through Work Distribution — like the store's monthly "issued details" workbook. */
export function IssuedTab({ canDelete, onChange }: { canDelete?: boolean; onChange?: () => void }) {
  const [month, setMonth] = useState(thisMonth());
  const [days, setDays] = useState<IssuedDay[] | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  async function remove(ids: string[], label: string) {
    setError('');
    const e = await deleteRequisitionLines(ids, label);
    if (e === 'cancelled') return;
    if (e) setError(e);
    setVersion((v) => v + 1);
    onChange?.();
  }

  useEffect(() => {
    if (version === 0) setDays(null);
    fetch(`/api/store/issued?month=${month}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Could not load the issued register.');
        setDays(d);
      })
      .catch((e) => {
        setError(e.message);
        setDays([]);
      });
  }, [month, version]);

  const monthTotal = (days ?? []).reduce((s, d) => s + d.total, 0);
  const byLocation = new Map<string, number>();
  for (const d of days ?? []) for (const l of d.locations) byLocation.set(l.site, (byLocation.get(l.site) ?? 0) + l.total);

  return (
    <div>
      <div className="store-toolbar">
        <MonthField value={month} onChange={(v) => v && setMonth(v)} />
        <span style={{ flex: 1 }} />
        <a className="btn btn-primary" href={`/api/store/issued/export?month=${month}`}>
          Export (Excel — sheet per day)
        </a>
      </div>
      <ErrorCard msg={error} />
      {days === null && <p>Loading…</p>}
      {days?.length === 0 && !error && <div className="card meta">Nothing was issued in this month.</div>}

      {days && days.length > 0 && (
        <div className="store-alert-strip">
          <div className="store-alert" style={{ cursor: 'default' }}>
            <strong>Nu. {money(monthTotal)}</strong>
            <span>Issued this month · {days.length} working day{days.length === 1 ? '' : 's'}</span>
          </div>
          {[...byLocation.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([site, amt]) => (
              <div key={site} className="store-alert" style={{ cursor: 'default' }}>
                <strong style={{ fontSize: 17 }}>Nu. {money(amt)}</strong>
                <span>{site}</span>
              </div>
            ))}
        </div>
      )}

      {days?.map((d) => (
        <details key={d.date} className="store-day" open>
          <summary>
            {fmtLongDate(d.date)}
            <span className="meta" style={{ fontWeight: 500 }}>
              {d.locations.length} location{d.locations.length === 1 ? '' : 's'} · Nu. {money(d.total)}
            </span>
          </summary>
          <div className="card" style={{ padding: 0 }}>
            <div className="table-scroll">
              <table className="plan-table">
                <thead>
                  <tr>
                    <th>Location</th>
                    <th>Code</th>
                    <th>Items</th>
                    <th>Qty</th>
                    <th>Unit</th>
                    <th style={{ textAlign: 'right' }}>Rate</th>
                    <th style={{ textAlign: 'right' }}>Amount</th>
                    <th>Returned</th>
                    {canDelete && <th style={{ width: 40 }} />}
                  </tr>
                </thead>
                <tbody>
                  {d.locations.map((loc) => (
                    <Fragment key={loc.site}>
                      {loc.lines.map((l, i) => (
                        <tr key={l.id}>
                          {i === 0 && (
                            <td rowSpan={loc.lines.length} style={{ verticalAlign: 'top', fontWeight: 600, background: '#fff' }}>
                              {loc.site}
                              <div className="meta" style={{ fontWeight: 400 }}>
                                {loc.unit}
                              </div>
                              {canDelete && loc.lines.length > 1 && (
                                <div style={{ marginTop: 8 }}>
                                  <DeleteButton
                                    label={`Delete all (${loc.lines.length})`}
                                    title="Delete everything issued to this location on this day"
                                    onClick={() => remove(loc.lines.map((x) => x.id), `${loc.site} on ${fmtLongDate(d.date)}`)}
                                  />
                                </div>
                              )}
                            </td>
                          )}
                          <td className="meta">{l.code ?? '—'}</td>
                          <td>
                            {l.item}
                            {l.specification && <span className="meta"> {l.specification}</span>}
                          </td>
                          <td>{qty(l.qty)}</td>
                          <td>{l.unit ?? ''}</td>
                          <td style={{ textAlign: 'right' }}>{money(l.rate)}</td>
                          <td style={{ textAlign: 'right' }}>{money(l.amount)}</td>
                          <td>{l.returned ? qty(l.returned) : <span className="meta">—</span>}</td>
                          {canDelete && (
                            <td>
                              <DeleteButton onClick={() => remove([l.id], `${l.item} issued to ${loc.site}`)} title="Delete this issue" />
                            </td>
                          )}
                        </tr>
                      ))}
                      <tr style={{ background: 'var(--green-50)', fontWeight: 700 }}>
                        <td colSpan={6} style={{ textAlign: 'right' }}>
                          Total — {loc.site}
                        </td>
                        <td style={{ textAlign: 'right' }}>{money(loc.total)}</td>
                        <td />
                        {canDelete && <td />}
                      </tr>
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </details>
      ))}
    </div>
  );
}
