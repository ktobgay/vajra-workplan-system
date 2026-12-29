'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import ExcelJS from 'exceljs';
import { toLocalISODate } from '@/lib/format';
import { ErrorCard, fmtDate, money, qty, type StoreItem } from '@/components/store/shared';
import type { FifoBatch } from '@/lib/fifoTypes';

export default function StockValuationDetailPage() {
  const [batches, setBatches] = useState<FifoBatch[]>([]);
  const [items, setItems] = useState<StoreItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [storeFilter, setStoreFilter] = useState('ALL');
  const [showZero, setShowZero] = useState(false);

  useEffect(() => {
    Promise.all([
      fetch('/api/store/fifo-valuation', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/tools-equipment', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : [])),
    ])
      .then(([ledgerData, itemsData]) => {
        if (!ledgerData) return setError('Only the Store & Procurement Section head (or Director) can see this.');
        // Items switched off in the store are left out, as in Store Section.
        const inUse = new Set((itemsData as StoreItem[]).filter((i) => i.active).map((i) => i.id));
        setBatches((ledgerData.batches as FifoBatch[]).filter((b) => inUse.has(b.toolId)));
        setItems(itemsData);
      })
      .catch(() => setError('Could not load the stock value. Reload the page to try again.'))
      .finally(() => setLoading(false));
  }, []);

  const itemById = useMemo(() => {
    const map = new Map<string, StoreItem>();
    for (const it of items) map.set(it.id, it);
    return map;
  }, [items]);

  const storeOptions = useMemo(() => {
    const names = new Set<string>();
    for (const b of batches) {
      const s = itemById.get(b.toolId)?.orgNode?.name || 'Shared';
      names.add(s);
    }
    return Array.from(names).sort();
  }, [batches, itemById]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return batches.filter((b) => {
      if (!showZero && b.qtyRemaining <= 0) return false;
      const storeName = itemById.get(b.toolId)?.orgNode?.name || 'Shared';
      if (storeFilter !== 'ALL' && storeName !== storeFilter) return false;
      if (q && !`${b.itemName} ${b.itemCode || ''} ${b.supplier} ${b.invoiceNo || ''} ${storeName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [batches, search, storeFilter, showZero, itemById]);

  const totals = useMemo(() => {
    let baseValue = 0;
    let totalGst = 0;
    let totalTransport = 0;
    let totalLoading = 0;
    let totalUnloading = 0;
    let totalLanded = 0;
    for (const b of filtered) {
      const ratio = b.qtyReceived > 0 ? b.qtyRemaining / b.qtyReceived : 0;
      baseValue += b.qtyRemaining * b.baseRate;
      totalGst += b.bstAmount * ratio;
      totalTransport += b.transportCharge * ratio;
      totalLoading += b.loadingCharge * ratio;
      totalUnloading += b.unloadingCharge * ratio;
      totalLanded += b.qtyRemaining * b.landedUnitRate;
    }
    return {
      baseValue: Math.round(baseValue * 100) / 100,
      totalGst: Math.round(totalGst * 100) / 100,
      totalTransport: Math.round(totalTransport * 100) / 100,
      totalLoading: Math.round(totalLoading * 100) / 100,
      totalUnloading: Math.round(totalUnloading * 100) / 100,
      totalLanded: Math.round(totalLanded * 100) / 100,
    };
  }, [filtered]);

  async function exportExcel() {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Stock_Value_Breakdown');
    ws.addRow([
      'Received Date',
      'Item',
      'Code',
      'Store',
      'Type',
      'Supplier',
      'Invoice No',
      'Qty Received',
      'Qty Remaining',
      'Unit',
      'Base Rate',
      'Base Remaining Value',
      'GST %',
      'Remaining GST',
      'Remaining Transport',
      'Remaining Loading',
      'Remaining Unloading',
      'Effective Unit Rate',
      'Remaining Total Value',
    ]);
    for (const b of filtered) {
      const ratio = b.qtyReceived > 0 ? b.qtyRemaining / b.qtyReceived : 0;
      const storeName = itemById.get(b.toolId)?.orgNode?.name || 'Shared';
      ws.addRow([
        fmtDate(b.receivedDate),
        b.itemName,
        b.itemCode || '',
        storeName,
        b.isUsedReturn ? `Used Return (${b.condition || 'Used'})` : 'Fresh Stock',
        b.supplier,
        b.invoiceNo || '',
        b.qtyReceived,
        b.qtyRemaining,
        b.unit || '',
        b.baseRate,
        Number((b.qtyRemaining * b.baseRate).toFixed(2)),
        b.bstPct,
        Number((b.bstAmount * ratio).toFixed(2)),
        Number((b.transportCharge * ratio).toFixed(2)),
        Number((b.loadingCharge * ratio).toFixed(2)),
        Number((b.unloadingCharge * ratio).toFixed(2)),
        b.landedUnitRate,
        Number((b.qtyRemaining * b.landedUnitRate).toFixed(2)),
      ]);
    }
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((c) => { c.width = 16; });
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stock_valuation_breakdown_${toLocalISODate(new Date())}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <Link href="/tool-checkouts?tab=fifo" className="btn btn-secondary">
            ← Back to Store Section
          </Link>
          <h1 style={{ margin: 0, fontSize: 20 }}>Stock Value Detailed Breakdown</h1>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => void exportExcel()}>
          Export Excel
        </button>
      </div>

      <ErrorCard msg={error} />

      {/* 6 Summary Breakdown Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10, marginBottom: 14 }}>
        <div className="card" style={{ margin: 0, padding: 12 }}>
          <div className="meta">Base Stock Value</div>
          <div style={{ fontSize: 18, fontWeight: 800 }}>Nu. {money(totals.baseValue)}</div>
        </div>
        <div className="card" style={{ margin: 0, padding: 12 }}>
          <div className="meta">Bhutan GST (Remaining)</div>
          <div style={{ fontSize: 18, fontWeight: 800 }}>Nu. {money(totals.totalGst)}</div>
        </div>
        <div className="card" style={{ margin: 0, padding: 12 }}>
          <div className="meta">Transportation (Remaining)</div>
          <div style={{ fontSize: 18, fontWeight: 800 }}>Nu. {money(totals.totalTransport)}</div>
        </div>
        <div className="card" style={{ margin: 0, padding: 12 }}>
          <div className="meta">Loading (Remaining)</div>
          <div style={{ fontSize: 18, fontWeight: 800 }}>Nu. {money(totals.totalLoading)}</div>
        </div>
        <div className="card" style={{ margin: 0, padding: 12 }}>
          <div className="meta">Unloading (Remaining)</div>
          <div style={{ fontSize: 18, fontWeight: 800 }}>Nu. {money(totals.totalUnloading)}</div>
        </div>
        <div className="card" style={{ margin: 0, padding: 12, background: 'var(--green-50)', border: '1px solid #a7f3d0' }}>
          <div className="meta" style={{ color: '#065f46' }}>Total Remaining Stock Value</div>
          <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--color-primary-green)' }}>Nu. {money(totals.totalLanded)}</div>
        </div>
      </div>

      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12, paddingBottom: 10, borderBottom: '1px solid var(--border)' }}>
          <strong>Batch-Wise Cost &amp; Value Breakdown ({filtered.length} batch{filtered.length === 1 ? '' : 'es'})</strong>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              value={storeFilter}
              onChange={(e) => setStoreFilter(e.target.value)}
              style={{ padding: '6px 8px', fontSize: 12.5, borderRadius: 6, border: '1px solid #cbd5e1' }}
            >
              <option value="ALL">All Stores</option>
              {storeOptions.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Search item, code, supplier, invoice…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ maxWidth: 240 }}
            />
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={showZero} onChange={(e) => setShowZero(e.target.checked)} />
              Show empty batches
            </label>
          </div>
        </div>

        {loading ? (
          <p className="meta">Loading stock valuation details…</p>
        ) : filtered.length === 0 ? (
          <p className="meta">No batches found.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {filtered.map((b) => {
              const storeName = itemById.get(b.toolId)?.orgNode?.name || 'Shared';
              const ratio = b.qtyReceived > 0 ? b.qtyRemaining / b.qtyReceived : 0;
              const remBase = Math.round(b.qtyRemaining * b.baseRate * 100) / 100;
              const remGst = Math.round(b.bstAmount * ratio * 100) / 100;
              const remTrans = Math.round(b.transportCharge * ratio * 100) / 100;
              const remLoad = Math.round(b.loadingCharge * ratio * 100) / 100;
              const remUnload = Math.round(b.unloadingCharge * ratio * 100) / 100;
              const remTotal = Math.round(b.qtyRemaining * b.landedUnitRate * 100) / 100;
              return (
                <div
                  key={b.id}
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: 10,
                    padding: '12px 14px',
                    background: b.qtyRemaining > 0 ? '#f8fafc' : '#fef2f2',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700, fontSize: 15, color: '#0f172a' }}>{b.itemName}</span>
                        {b.itemCode && (
                          <span style={{ padding: '1px 6px', borderRadius: 4, background: '#fff', border: '1px solid var(--border)', fontSize: 11.5, fontWeight: 600 }}>
                            {b.itemCode}
                          </span>
                        )}
                        <span style={{ padding: '1px 8px', borderRadius: 999, background: '#e2e8f0', color: '#334155', fontSize: 11.5, fontWeight: 600 }}>
                          {storeName}
                        </span>
                        {b.isUsedReturn && (
                          <span style={{ padding: '1px 8px', borderRadius: 999, background: '#fef3c7', color: '#92400e', fontSize: 11, fontWeight: 700 }}>
                            USED · {b.condition || 'Used'} (-{b.depreciationPct ?? 0}%)
                          </span>
                        )}
                      </div>
                      <div className="meta" style={{ marginTop: 4 }}>
                        Date: <b>{fmtDate(b.receivedDate)}</b> · Supplier: <b>{b.supplier}</b>
                        {b.invoiceNo && <> · Inv: <b>{b.invoiceNo}</b></>}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
                      <div style={{ textAlign: 'right' }}>
                        <div className="meta" style={{ fontSize: 11 }}>Stock Remaining</div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: b.qtyRemaining > 0 ? 'var(--color-primary-green)' : '#b91c1c' }}>
                          {qty(b.qtyRemaining, b.unit)} <span className="meta" style={{ fontWeight: 500 }}>/ {qty(b.qtyReceived, b.unit)}</span>
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div className="meta" style={{ fontSize: 11 }}>Unit Rate</div>
                        <div style={{ fontSize: 14, fontWeight: 700 }}>Nu. {money(b.landedUnitRate)}</div>
                      </div>
                      <div style={{ textAlign: 'right', padding: '4px 10px', borderRadius: 8, background: 'var(--green-50)', border: '1px solid #a7f3d0' }}>
                        <div className="meta" style={{ fontSize: 11, color: '#065f46' }}>Remaining Value</div>
                        <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--color-primary-green)' }}>Nu. {money(remTotal)}</div>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 8, background: '#fff', padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(0,0,0,0.07)' }}>
                    <div>
                      <div className="meta" style={{ fontSize: 11 }}>Base Rate &amp; Value</div>
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>Nu. {money(remBase)} <span className="meta">(@ {money(b.baseRate)})</span></div>
                    </div>
                    <div>
                      <div className="meta" style={{ fontSize: 11 }}>Bhutan GST ({b.bstPct}%)</div>
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>Nu. {money(remGst)}</div>
                    </div>
                    <div>
                      <div className="meta" style={{ fontSize: 11 }}>Transportation</div>
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>Nu. {money(remTrans)}</div>
                    </div>
                    <div>
                      <div className="meta" style={{ fontSize: 11 }}>Loading</div>
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>Nu. {money(remLoad)}</div>
                    </div>
                    <div>
                      <div className="meta" style={{ fontSize: 11 }}>Unloading</div>
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>Nu. {money(remUnload)}</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
