'use client';

import { Fragment, useMemo, useState } from 'react';
import { Chips, DeleteButton, fmtDate, money, qty, StockBadge } from '@/components/store/shared';
import { DownloadButtons } from './shared';
import { amountOf, itemRecord, sizeLabel, type SafetyItemRow, type SafetyMovementRow } from '@/lib/safetyStoreTypes';

type Filter = 'ALL' | 'OUT' | 'LOW';
const right = { textAlign: 'right' as const, whiteSpace: 'nowrap' as const };

/** Receive, issue and balance of every item. Opening an item shows its record line by line. */
export default function BalanceTab({ items, movements, onDelete }: { items: SafetyItemRow[]; movements: SafetyMovementRow[]; onDelete: (m: SafetyMovementRow) => void }) {
  const [filter, setFilter] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState('');
  const active = useMemo(() => items.filter((i) => i.active), [items]);
  const count = (l: Filter) => active.filter((i) => i.level === l).length;
  const q = search.trim().toLowerCase();
  const shown = active.filter((i) => (filter === 'ALL' || i.level === filter) && (!q || `${i.description} ${i.size} ${i.remarks ?? ''}`.toLowerCase().includes(q)));

  return (
    <div>
      <div className="store-toolbar">
        <Chips<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { key: 'ALL', label: 'All items', count: active.length },
            { key: 'OUT', label: 'Out of stock', count: count('OUT') },
            { key: 'LOW', label: 'Low stock', count: count('LOW') },
          ]}
        />
        <input type="search" aria-label="Search items" placeholder="Search items…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <DownloadButtons params={{ what: 'stock' }} disabled={active.length === 0} />
      </div>
      <div className="card" style={{ padding: 0 }}>
        <div className="table-scroll">
          <table className="plan-table">
            <thead>
              <tr>
                <th>Description</th>
                <th>Size</th>
                <th style={right}>Opening</th>
                <th style={right}>Received</th>
                <th style={right}>Issued</th>
                <th style={right}>Balance</th>
                <th style={right}>Min. level</th>
                <th>Status</th>
                <th style={right}>Rate</th>
                <th style={right}>Amount</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <Fragment key={i.id}>
                  <tr>
                    <td>{i.description}</td>
                    <td>{sizeLabel(i.size)}</td>
                    <td style={right}>{qty(i.openingQty)}</td>
                    <td style={right}>{qty(i.received)}</td>
                    <td style={right}>{qty(i.issued)}</td>
                    <td style={{ ...right, fontWeight: 700 }}>{qty(i.balance)}</td>
                    <td style={right}>{qty(i.minStock)}</td>
                    <td>
                      <StockBadge level={i.level} />
                    </td>
                    <td style={right}>{money(i.rate)}</td>
                    <td style={right}>{money(amountOf(i.balance, i.rate))}</td>
                    <td>
                      <button type="button" className="btn btn-secondary" aria-expanded={open === i.id} onClick={() => setOpen(open === i.id ? '' : i.id)}>
                        {open === i.id ? 'Close' : 'Record'}
                      </button>
                    </td>
                  </tr>
                  {open === i.id && (
                    <tr>
                      <td colSpan={11} style={{ background: 'var(--bg-subtle)' }}>
                        <ItemRecord item={i} movements={movements} onDelete={onDelete} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {shown.length > 0 && (
                <tr>
                  <td colSpan={9} style={{ ...right, fontWeight: 700 }}>
                    Total value in store
                  </td>
                  <td style={{ ...right, fontWeight: 700 }}>{money(shown.reduce((n, i) => n + amountOf(i.balance, i.rate), 0))}</td>
                  <td></td>
                </tr>
              )}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={11} className="meta">
                    {active.length === 0 ? 'No items in the Safety Store yet.' : 'No items match.'}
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

function ItemRecord({ item, movements, onDelete }: { item: SafetyItemRow; movements: SafetyMovementRow[]; onDelete: (m: SafetyMovementRow) => void }) {
  const rows = itemRecord(item, movements);
  return (
    <div style={{ padding: '6px 0' }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <strong>
          {item.description}, {sizeLabel(item.size)}
        </strong>
        <DownloadButtons params={{ what: 'item', item: item.id }} />
      </div>
      <table className="plan-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Issued to</th>
            <th style={right}>Receive</th>
            <th style={right}>Issue</th>
            <th style={right}>Balance</th>
            <th style={right}>Rate</th>
            <th style={right}>Amount</th>
            <th>Remarks</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td colSpan={4} className="meta">
              Opening qty
            </td>
            <td style={{ ...right, fontWeight: 700 }}>{qty(item.openingQty)}</td>
            <td colSpan={4}></td>
          </tr>
          {rows.map((m) => (
            <tr key={m.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(m.date)}</td>
              <td>{m.personName}</td>
              <td style={right}>{m.kind === 'RECEIVE' ? qty(m.quantity) : ''}</td>
              <td style={right}>{m.kind === 'ISSUE' ? qty(m.quantity) : ''}</td>
              <td style={{ ...right, fontWeight: 700 }}>{qty(m.balance)}</td>
              <td style={right}>{money(m.rate)}</td>
              <td style={right}>{money(amountOf(m.quantity, m.rate))}</td>
              <td>{m.remarks}</td>
              <td>
                <DeleteButton title="Delete this entry" onClick={() => onDelete(m)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
