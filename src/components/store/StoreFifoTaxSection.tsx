'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import ExcelJS from 'exceljs';
import { DateField } from '@/components/DateField';
import { availableOf, itemKey, stockLevel } from '@/lib/storeStock';
import { formatDateTime12h, toLocalISODate } from '@/lib/format';
import { issuedQuantity, requisitionStatus } from '@/lib/toolRequisition';
import type { RequisitionRow } from './RequisitionsTab';
import { ErrorCard, fetchJson, fmtDate, money, qty, type StoreItem } from './shared';
import type { FifoBatch, FifoIssueLog, FifoIssueReturn, FifoLedger, StoreAuditEntry } from '@/lib/fifoTypes';

type Props = {
  items: StoreItem[];
  storeUnits: { id: string; name: string }[];
  requisitions?: RequisitionRow[];
  /** Items are Master Data: only the store head adds, edits or removes them. */
  canEditItems: boolean;
  onReload: () => Promise<void>;
};

const today = () => toLocalISODate(new Date());
const r2 = (n: number) => Math.round(n * 100) / 100;

/** One change to stock; the server works out the batches. */
const send = <T,>(body: Record<string, unknown>) =>
  fetchJson<T>('/api/store/fifo-valuation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const patchLine = (r: RequisitionRow, body: Record<string, number>) =>
  fetchJson(`/api/work-distributions/${r.group.workDistribution.id}/groups/${r.group.id}/tools/${r.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

type StockStatus = 'IN_STOCK' | 'ALMOST_LOW' | 'LOW' | 'OUT' | 'UNTRACKED';
const STATUS: Record<StockStatus, { label: string; row: string; border: string; badge: { background: string; color: string } }> = {
  IN_STOCK: { label: 'IN STOCK', row: '#f0fdf4', border: '#bbf7d0', badge: { background: '#dcfce7', color: '#15803d' } },
  ALMOST_LOW: { label: 'REORDER SOON', row: '#fefce8', border: '#fef08a', badge: { background: '#fef08a', color: '#a16207' } },
  LOW: { label: 'LOW', row: '#ffedd5', border: '#fed7aa', badge: { background: '#fed7aa', color: '#c2410c' } },
  OUT: { label: 'OUT', row: '#fef2f2', border: '#fecaca', badge: { background: '#fee2e2', color: '#b91c1c' } },
  UNTRACKED: { label: 'NOT TRACKED', row: '#fff', border: 'var(--border)', badge: { background: '#f3f4f1', color: '#67706a' } },
};

/** Low = at the minimum level; reorder soon = close to it (or 5 and under when no minimum is set). */
function statusOf(it: StoreItem): StockStatus {
  const lvl = stockLevel(it);
  if (lvl !== 'OK') return lvl;
  const avail = availableOf(it) ?? 0;
  return avail <= (it.minStock != null ? it.minStock + Math.max(2, Math.ceil(it.minStock * 0.25)) : 5) ? 'ALMOST_LOW' : 'IN_STOCK';
}

/** What can go to this requisition: its own quantity is already held back for it. */
const availableFor = (r: RequisitionRow, it: StoreItem | undefined) => {
  const avail = it ? availableOf(it) : null;
  return avail == null ? null : avail + (requisitionStatus(r) === 'REQUESTED' ? r.quantityRequested : 0);
};

function ReturnCell({ row, busy, onReturn }: { row: RequisitionRow; busy: boolean; onReturn: (n: number) => void }) {
  const [n, setN] = useState('');
  const issued = issuedQuantity(row) ?? 0;
  const bad = n === '' || !Number.isInteger(Number(n)) || Number(n) < 0 || Number(n) > issued;
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <input type="number" min={0} max={issued} placeholder="Qty" value={n} onChange={(e) => setN(e.target.value)} style={{ width: 64 }} title="Quantity that came back unused; 0 if all of it was used" aria-label="Quantity returned" />
      <button type="button" className="btn btn-secondary" disabled={busy || bad} style={{ padding: '4px 9px', fontSize: 12 }} onClick={() => onReturn(Number(n))}>
        Record return
      </button>
    </span>
  );
}

export function StoreFifoTaxSection({ items, storeUnits, requisitions = [], canEditItems, onReload }: Props) {
  const [batches, setBatches] = useState<FifoBatch[]>([]);
  const [issues, setIssues] = useState<FifoIssueLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<StoreAuditEntry[]>([]);
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'IN_STOCK' | 'LOW_OUT'>('ALL');
  const [modalMode, setModalMode] = useState<'none' | 'stock_in' | 'stock_out' | 'issue_req' | 'add_item' | 'edit_item' | 'edit_batch' | 'export_excel' | 'item_details' | 'return_used' | 'site_details'>('none');
  const [detailItemId, setDetailItemId] = useState('');
  const [detailSiteName, setDetailSiteName] = useState('');
  const [activeReturnIssue, setActiveReturnIssue] = useState<FifoIssueLog | null>(null);
  const [retQty, setRetQty] = useState('');
  const [retDate, setRetDate] = useState(() => today());
  const [retCondition, setRetCondition] = useState<'Good' | 'Used' | 'Damaged'>('Used');
  const [retDepPct, setRetDepPct] = useState('20');
  const [retItemPrice, setRetItemPrice] = useState('');
  const [retStoreId, setRetStoreId] = useState('');
  const [retRemarks, setRetRemarks] = useState('');
  const [expSheets, setExpSheets] = useState<{ items: boolean; reorder: boolean; requisitions: boolean; batches: boolean; issued: boolean; audit: boolean }>({
    items: true,
    reorder: false,
    requisitions: false,
    batches: false,
    issued: false,
    audit: false,
  });
  const [expFromDate, setExpFromDate] = useState('');
  const [expToDate, setExpToDate] = useState('');
  const [expStoreId, setExpStoreId] = useState('');
  const [expSite, setExpSite] = useState('');
  const [expSupplier, setExpSupplier] = useState('');
  const [expStatus, setExpStatus] = useState<'ALL' | 'IN_STOCK' | 'REORDER' | 'LOW' | 'OUT' | 'USED'>('ALL');
  const [expKeyword, setExpKeyword] = useState('');
  const [activeReq, setActiveReq] = useState<RequisitionRow | null>(null);
  const [reqIssueQty, setReqIssueQty] = useState('');
  const [reqIssuedSite, setReqIssuedSite] = useState('');
  const [reqIssuedPerson, setReqIssuedPerson] = useState('');
  const [reqPurpose, setReqPurpose] = useState('');
  const [ledgerTab, setLedgerTab] = useState<'items' | 'requisitions' | 'batches' | 'history'>('items');
  const [itemsViewMode, setItemsViewMode] = useState<'list' | 'card'>('list');
  const [historyView, setHistoryView] = useState<'issued' | 'audit'>('issued');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [reqFilter, setReqFilter] = useState<'REQUESTED' | 'ISSUED' | 'RETURNED' | 'ALL'>('REQUESTED');
  const [reqSiteFilter, setReqSiteFilter] = useState('');
  const [siteSuggestions, setSiteSuggestions] = useState<string[]>([]);
  const [outCart, setOutCart] = useState<Array<{ toolId: string; name: string; unit: string | null; qty: number }>>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [okMsg, setOkMsg] = useState('');

  // Store Items table column filters & sort
  const [colItemFilter, setColItemFilter] = useState('');
  const [colStoreFilter, setColStoreFilter] = useState('ALL');
  const [colStatusFilter, setColStatusFilter] = useState<'ALL' | 'IN_STOCK' | 'ALMOST_LOW' | 'LOW' | 'OUT'>('ALL');
  const [colAvailFilter, setColAvailFilter] = useState<'ALL' | 'GT0' | 'EQ0'>('ALL');
  const [colAlertFilter, setColAlertFilter] = useState<'ALL' | 'SET' | 'UNSET'>('ALL');
  const [colBatchesFilter, setColBatchesFilter] = useState<'ALL' | 'HAS' | 'NONE'>('ALL');
  const [colRateFilter, setColRateFilter] = useState<'ALL' | 'GT0' | 'EQ0'>('ALL');
  const [colValueFilter, setColValueFilter] = useState<'ALL' | 'GT0' | 'EQ0'>('ALL');
  const [colSort, setColSort] = useState<'DEFAULT' | 'ITEM_ASC' | 'AVAIL_DESC' | 'AVAIL_ASC' | 'RATE_DESC' | 'VAL_DESC' | 'BATCH_DESC'>('DEFAULT');

  // Stock In state (with Min Stock Alert decided at Stock In + inline New Item)
  const [toolId, setToolId] = useState('');
  const [stockInSearch, setStockInSearch] = useState('');
  const [stockInListOpen, setStockInListOpen] = useState(false);
  const [isNewItemIn, setIsNewItemIn] = useState(false);
  const [newInName, setNewInName] = useState('');
  const [newInCode, setNewInCode] = useState('');
  const [newInUnit, setNewInUnit] = useState('');
  const [newInOrgNodeId, setNewInOrgNodeId] = useState('');
  const [receivedDate, setReceivedDate] = useState(() => today());
  const [supplier, setSupplier] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [qtyIn, setQtyIn] = useState('');
  const [unitIn, setUnitIn] = useState('');
  const [baseRate, setBaseRate] = useState('');
  const [bstPct, setBstPct] = useState('5');
  const [transportCharge, setTransportCharge] = useState('0');
  const [loadingCharge, setLoadingCharge] = useState('0');
  const [unloadingCharge, setUnloadingCharge] = useState('0');
  const [minStockIn, setMinStockIn] = useState('');
  const [createNewBatch, setCreateNewBatch] = useState(true);
  const [targetBatchId, setTargetBatchId] = useState('');
  const [inOrgNodeId, setInOrgNodeId] = useState('');
  const [stockInType, setStockInType] = useState<'new' | 'ho_return'>('new');
  const [hoFromSite, setHoFromSite] = useState('');
  const [hoCondition, setHoCondition] = useState<'Good' | 'Used' | 'Damaged'>('Used');
  const [hoDepPct, setHoDepPct] = useState('20');

  // Stock Out state (with Advance Search + Batch Selection + Store Filter)
  const [issueToolId, setIssueToolId] = useState('');
  const [issueSearch, setIssueSearch] = useState('');
  const [issueListOpen, setIssueListOpen] = useState(false);
  const [outStoreFilter, setOutStoreFilter] = useState('ALL');
  const [outIssueMode, setOutIssueMode] = useState<'site' | 'transfer'>('site');
  const [transferDestStoreId, setTransferDestStoreId] = useState('');
  const [outBatchMode, setOutBatchMode] = useState<'auto' | 'manual'>('auto');
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [manualBatchQty, setManualBatchQty] = useState<Record<string, string>>({});
  const [issueDate, setIssueDate] = useState(() => today());
  const [issueQty, setIssueQty] = useState('');
  const [issuedSite, setIssuedSite] = useState('');
  const [issuedPerson, setIssuedPerson] = useState('');
  const [purpose, setPurpose] = useState('');

  // Add/Edit Item state
  const [editItemId, setEditItemId] = useState('');
  const [itemName, setItemName] = useState('');
  const [itemCode, setItemCode] = useState('');
  const [itemUnit, setItemUnit] = useState('');
  const [itemSpec, setItemSpec] = useState('');
  const [itemRate, setItemRate] = useState('');
  const [itemQty, setItemQty] = useState('');
  const [itemMinStock, setItemMinStock] = useState('');
  const [itemOrgNodeId, setItemOrgNodeId] = useState('');

  // Edit Batch state
  const [editBatchId, setEditBatchId] = useState('');

  const activeItems = useMemo(() => items.filter((i) => i.active), [items]);

  const supplierOptions = useMemo(() => {
    const set = new Set<string>();
    for (const b of batches) {
      const s = (b.supplier || '').trim();
      if (s && s.toLowerCase() !== 'supplier') set.add(s);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [batches]);

  // The same item in different stores.
  const itemsByNameMap = useMemo(() => {
    const map = new Map<string, StoreItem[]>();
    for (const it of activeItems) {
      const k = itemKey(it.name, it.specification);
      const arr = map.get(k) || [];
      arr.push(it);
      map.set(k, arr);
    }
    return map;
  }, [activeItems]);
  const pendingRequisitions = useMemo(
    () => requisitions.filter((r) => requisitionStatus(r) === 'REQUESTED'),
    [requisitions]
  );

  function openRequisitionConfirm(r: RequisitionRow) {
    setErr('');
    setOkMsg('');
    setActiveReq(r);
    setReqIssueQty(String(r.quantityRequested));
    setReqIssuedSite(r.group.siteLocation || r.group.orgNode.name || '');
    setReqIssuedPerson('');
    setReqPurpose('Requisition Issue');
    setModalMode('issue_req');
  }

  async function confirmRequisitionIssue(e: React.FormEvent) {
    e.preventDefault();
    if (!activeReq) return;
    const qtyToIssue = Number(reqIssueQty || 0);
    if (!(qtyToIssue > 0)) {
      setErr('Enter quantity > 0.');
      return;
    }
    setErr('');
    setOkMsg('');
    setBusy(true);
    try {
      const res = await patchLine(activeReq, { quantityIssued: qtyToIssue });
      if (!res.ok) {
        setErr(`${activeReq.tool.name}: ${res.error}`);
        return;
      }
      const note = await send<{ issueLog: FifoIssueLog }>({
        action: 'LINE_NOTE',
        lineId: activeReq.id,
        issuedSite: reqIssuedSite,
        issuedPerson: reqIssuedPerson,
        purpose: reqPurpose,
      });
      const to = [reqIssuedSite.trim(), reqIssuedPerson.trim()].filter(Boolean).join(' · ');
      setModalMode('none');
      setActiveReq(null);
      setOkMsg(
        `Issued ${qtyToIssue} ${activeReq.tool.unit || 'units'} of ${activeReq.tool.name} to ${to}${note.ok ? ` · Cost: Nu. ${money(note.data.issueLog.totalFifoCost)}` : ''}.`
      );
      await Promise.all([load(), onReload()]);
    } finally {
      setBusy(false);
    }
  }

  async function remove(body: Record<string, unknown>, question: string) {
    if (!confirm(question)) return;
    setErr('');
    setOkMsg('');
    setBusy(true);
    const res = await send(body);
    if (!res.ok) setErr(res.error);
    await Promise.all([load(), onReload()]);
    setBusy(false);
  }

  const load = useCallback(async () => {
    const res = await fetchJson<FifoLedger>('/api/store/fifo-valuation', { cache: 'no-store' });
    if (!res.ok) {
      setErr(res.error);
      return;
    }
    setBatches(res.data.batches);
    setIssues(res.data.issues);
    setAuditLogs(res.data.auditLogs);
  }, []);

  useEffect(() => {
    void load();
    fetch(`/api/tool-checkouts?issueOptions=${today()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.projects)) {
          const set = new Set<string>();
          for (const p of d.projects) {
            if (p.name) set.add(p.name);
            for (const s of p.sites || []) if (s) set.add(s);
          }
          setSiteSuggestions(Array.from(set));
        }
      })
      .catch(() => {});
  }, [load]);

  const totals = useMemo(() => {
    let baseValue = 0;
    let stockValue = 0;
    let totalBst = 0;
    let totalTransport = 0;
    let totalLoading = 0;
    let totalUnloading = 0;
    let totalIssuedCost = 0;
    const inUse = new Set(activeItems.map((i) => i.id));
    for (const b of batches) {
      if (!inUse.has(b.toolId)) continue;
      baseValue += b.qtyRemaining * b.baseRate;
      stockValue += b.qtyRemaining * b.landedUnitRate;
      totalBst += b.bstAmount;
      totalTransport += b.transportCharge;
      totalLoading += b.loadingCharge;
      totalUnloading += b.unloadingCharge;
    }
    for (const iss of issues) {
      if (!iss.transfer) totalIssuedCost += iss.totalFifoCost;
    }
    return {
      baseValue: Math.round(baseValue * 100) / 100,
      stockValue: Math.round(stockValue * 100) / 100,
      totalBst: Math.round(totalBst * 100) / 100,
      totalTransport: Math.round(totalTransport * 100) / 100,
      totalLoading: Math.round(totalLoading * 100) / 100,
      totalUnloading: Math.round(totalUnloading * 100) / 100,
      totalIssuedCost: Math.round(totalIssuedCost * 100) / 100,
    };
  }, [batches, issues, activeItems]);

  const stockAlertCounts = useMemo(() => {
    let out = 0;
    let low = 0;
    for (const it of activeItems) {
      const lvl = stockLevel(it);
      if (lvl === 'OUT') out += 1;
      else if (lvl === 'LOW') low += 1;
    }
    return { out, low, total: out + low };
  }, [activeItems]);

  const batchesByTool = useMemo(() => {
    const map = new Map<string, FifoBatch[]>();
    for (const b of batches) {
      if (b.qtyRemaining <= 0) continue;
      const list = map.get(b.toolId) || [];
      list.push(b);
      map.set(b.toolId, list);
    }
    return map; // the server sends them in the order they are used
  }, [batches]);

  const storeFilterOptions = useMemo(() => {
    const names = new Set<string>();
    for (const it of activeItems) {
      if (it.orgNode?.name) names.add(it.orgNode.name);
    }
    return Array.from(names).sort();
  }, [activeItems]);

  const hasColFilters =
    colItemFilter.trim() !== '' ||
    colStoreFilter !== 'ALL' ||
    colStatusFilter !== 'ALL' ||
    colAvailFilter !== 'ALL' ||
    colAlertFilter !== 'ALL' ||
    colBatchesFilter !== 'ALL' ||
    colRateFilter !== 'ALL' ||
    colValueFilter !== 'ALL' ||
    colSort !== 'DEFAULT';

  const resetColFilters = () => {
    setColItemFilter('');
    setColStoreFilter('ALL');
    setColStatusFilter('ALL');
    setColAvailFilter('ALL');
    setColAlertFilter('ALL');
    setColBatchesFilter('ALL');
    setColRateFilter('ALL');
    setColValueFilter('ALL');
    setColSort('DEFAULT');
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const cq = colItemFilter.trim().toLowerCase();
    const list = activeItems.filter((it) => {
      const avail = availableOf(it) ?? 0;
      const lvl = stockLevel(it);
      const itemBatches = batchesByTool.get(it.id) || [];
      const fifoVal = itemBatches.reduce((s, b) => s + b.qtyRemaining * b.landedUnitRate, 0);
      const oldestRate = itemBatches[0]?.landedUnitRate ?? it.rate ?? 0;
      const storeName = it.orgNode?.name || 'Shared';
      const statusText = statusOf(it);

      if (stockFilter === 'IN_STOCK' && avail <= 0) return false;
      if (stockFilter === 'LOW_OUT' && lvl !== 'OUT' && lvl !== 'LOW') return false;
      if (q && !`${it.name} ${it.code || ''} ${storeName}`.toLowerCase().includes(q)) return false;

      if (cq && !`${it.name} ${it.code || ''} ${it.unit || ''}`.toLowerCase().includes(cq)) return false;
      if (colStoreFilter !== 'ALL' && storeName !== colStoreFilter) return false;
      if (colStatusFilter !== 'ALL' && statusText !== colStatusFilter) return false;
      if (colAvailFilter === 'GT0' && avail <= 0) return false;
      if (colAvailFilter === 'EQ0' && avail > 0) return false;
      if (colAlertFilter === 'SET' && it.minStock == null) return false;
      if (colAlertFilter === 'UNSET' && it.minStock != null) return false;
      if (colBatchesFilter === 'HAS' && itemBatches.length === 0) return false;
      if (colBatchesFilter === 'NONE' && itemBatches.length > 0) return false;
      if (colRateFilter === 'GT0' && oldestRate <= 0) return false;
      if (colRateFilter === 'EQ0' && oldestRate > 0) return false;
      if (colValueFilter === 'GT0' && fifoVal <= 0) return false;
      if (colValueFilter === 'EQ0' && fifoVal > 0) return false;

      return true;
    });

    if (colSort === 'DEFAULT') {
      return [...list].sort((a, b) => {
        const aB = batchesByTool.get(a.id) || [];
        const bB = batchesByTool.get(b.id) || [];
        const aLatest = aB.reduce((m, x) => (x.createdAt > m ? x.createdAt : m), '');
        const bLatest = bB.reduce((m, x) => (x.createdAt > m ? x.createdAt : m), '');
        if (aLatest && bLatest) return bLatest.localeCompare(aLatest);
        if (aLatest) return -1;
        if (bLatest) return 1;
        return 0;
      });
    }
    return [...list].sort((a, b) => {
      const aAvail = availableOf(a) ?? 0;
      const bAvail = availableOf(b) ?? 0;
      const aBatches = batchesByTool.get(a.id) || [];
      const bBatches = batchesByTool.get(b.id) || [];
      const aRate = aBatches[0]?.landedUnitRate ?? a.rate ?? 0;
      const bRate = bBatches[0]?.landedUnitRate ?? b.rate ?? 0;
      const aVal = aBatches.reduce((s, x) => s + x.qtyRemaining * x.landedUnitRate, 0);
      const bVal = bBatches.reduce((s, x) => s + x.qtyRemaining * x.landedUnitRate, 0);

      if (colSort === 'ITEM_ASC') return a.name.localeCompare(b.name);
      if (colSort === 'AVAIL_DESC') return bAvail - aAvail;
      if (colSort === 'AVAIL_ASC') return aAvail - bAvail;
      if (colSort === 'RATE_DESC') return bRate - aRate;
      if (colSort === 'VAL_DESC') return bVal - aVal;
      if (colSort === 'BATCH_DESC') return bBatches.length - aBatches.length;
      return 0;
    });
  }, [
    activeItems,
    search,
    stockFilter,
    batchesByTool,
    colItemFilter,
    colStoreFilter,
    colStatusFilter,
    colAvailFilter,
    colAlertFilter,
    colBatchesFilter,
    colRateFilter,
    colValueFilter,
    colSort,
  ]);

  // Live Total Amount calculation
  const qtyNum = Number(qtyIn || 0);
  const rateNum = Number(baseRate || 0);
  const bstNum = Number(bstPct || 0);
  const transNum = Number(transportCharge || 0);
  const loadNum = Number(loadingCharge || 0);
  const unloadNum = Number(unloadingCharge || 0);
  const baseSub = qtyNum * rateNum;
  const bstAmt = Math.round(baseSub * (bstNum / 100) * 100) / 100;
  const landedTotal = Math.round((baseSub + bstAmt + transNum + loadNum + unloadNum) * 100) / 100;
  const landedUnit = qtyNum > 0 ? Math.round((landedTotal / qtyNum) * 100) / 100 : 0;

  const fifoPreview = useMemo(() => {
    const list = issueToolId ? batchesByTool.get(issueToolId) || [] : [];
    const avail = list.reduce((s, b) => s + b.qtyRemaining, 0);
    if (!issueToolId) return { avail, totalCost: 0, breakdown: [] as Array<{ batch: FifoBatch; take: number; cost: number }> };
    if (outBatchMode === 'manual') {
      const breakdown: Array<{ batch: FifoBatch; take: number; cost: number }> = [];
      let totalCost = 0;
      for (const b of list) {
        const take = Math.max(0, Number(manualBatchQty[b.id] || 0));
        if (take > 0) {
          const cost = Math.round(take * b.landedUnitRate * 100) / 100;
          totalCost += cost;
          breakdown.push({ batch: b, take, cost });
        }
      }
      return { avail, totalCost: Math.round(totalCost * 100) / 100, breakdown };
    }
    const reqQty = Number(issueQty || 0);
    if (reqQty <= 0) return { avail, totalCost: 0, breakdown: [] as Array<{ batch: FifoBatch; take: number; cost: number }> };
    let rem = reqQty;
    let totalCost = 0;
    const breakdown: Array<{ batch: FifoBatch; take: number; cost: number }> = [];
    for (const b of list) {
      if (rem <= 0) break;
      const take = Math.min(b.qtyRemaining, rem);
      const cost = Math.round(take * b.landedUnitRate * 100) / 100;
      totalCost += cost;
      breakdown.push({ batch: b, take, cost });
      rem = Math.round((rem - take) * 1000) / 1000;
    }
    return { avail, totalCost: Math.round(totalCost * 100) / 100, breakdown };
  }, [issueToolId, issueQty, batchesByTool, outBatchMode, manualBatchQty]);

  // Batches of a bill only change with the bill, so stock can't be added to them.
  const restockable = (toolId && batchesByTool.get(toolId)?.filter((b) => !b.receiptLineId)) || [];
  const restockId = restockable.some((b) => b.id === targetBatchId) ? targetBatchId : restockable[restockable.length - 1]?.id ?? '';
  const newBatch = stockInType === 'ho_return' || isNewItemIn || createNewBatch || restockable.length === 0;

  async function submitStockIn(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setOkMsg('');
    setBusy(true);
    try {
      const payload =
        modalMode === 'edit_batch'
          ? {
              action: 'EDIT_BATCH',
              batchId: editBatchId,
              receivedDate,
              supplier,
              invoiceNo,
              qtyReceived: qtyNum,
              baseRate: rateNum,
              bstPct: bstNum,
              transportCharge: transNum,
              loadingCharge: loadNum,
              unloadingCharge: unloadNum,
            }
          : {
              action: 'ADD_BATCH',
              toolId: isNewItemIn ? '' : toolId,
              newItem: isNewItemIn
                ? { name: newInName, code: newInCode, unit: newInUnit, orgNodeId: newInOrgNodeId }
                : undefined,
              receivedDate,
              supplier,
              invoiceNo,
              unit: !isNewItemIn && unitIn.trim() ? unitIn.trim() : undefined,
              targetOrgNodeId: !isNewItemIn && toolId ? inOrgNodeId : undefined,
              createNewBatch: newBatch,
              targetBatchId: newBatch ? undefined : restockId,
              qty: qtyNum,
              baseRate: rateNum,
              bstPct: stockInType === 'ho_return' ? 0 : bstNum,
              transportCharge: stockInType === 'ho_return' ? 0 : transNum,
              loadingCharge: stockInType === 'ho_return' ? 0 : loadNum,
              unloadingCharge: stockInType === 'ho_return' ? 0 : unloadNum,
              minStock: minStockIn,
              ...(stockInType === 'ho_return'
                ? {
                    isUsedReturn: true,
                    returnedFromSite: hoFromSite,
                    condition: hoCondition,
                    depreciationPct: Number(hoDepPct || 0),
                    originalRate: rateNum,
                  }
                : {}),
            };
      const res = await fetch('/api/store/fifo-valuation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(d.error || 'Failed to save stock.');
        return;
      }
      setModalMode('none');
      setOkMsg(modalMode === 'edit_batch' ? 'Batch updated successfully.' : `Stock added: ${d.batch?.itemName} @ Nu. ${money(d.batch?.landedUnitRate)} / ${d.batch?.unit || 'unit'}.`);
      await Promise.all([load(), onReload()]);
    } finally {
      setBusy(false);
    }
  }

  async function recordReturn(r: RequisitionRow, n: number) {
    setErr('');
    setOkMsg('');
    setBusy(true);
    const res = await patchLine(r, { quantityReturned: n });
    if (res.ok) setOkMsg(`${r.tool.name}: ${n} ${r.tool.unit || 'units'} returned, ${(issuedQuantity(r) ?? 0) - n} used.`);
    else setErr(`${r.tool.name}: ${res.error}`);
    await Promise.all([load(), onReload()]);
    setBusy(false);
  }

  async function issueAllForSite(siteLabel: string, list: RequisitionRow[]) {
    const waiting = list.filter((r) => requisitionStatus(r) === 'REQUESTED');
    if (waiting.length === 0) return;
    if (!confirm(`Issue all ${waiting.length} requested item(s) for "${siteLabel}"?`)) return;
    setErr('');
    setOkMsg('');
    setBusy(true);
    const failed: string[] = [];
    for (const r of waiting) {
      const res = await patchLine(r, { quantityIssued: r.quantityRequested });
      if (!res.ok) failed.push(`${r.tool.name}: ${res.error}`);
    }
    if (failed.length) setErr(failed.join(' · '));
    if (failed.length < waiting.length) setOkMsg(`Issued ${waiting.length - failed.length} item(s) for ${siteLabel}.`);
    await Promise.all([load(), onReload()]);
    setBusy(false);
  }

  const inDateRange = useCallback(
    (isoDate: string) => {
      const d = isoDate.slice(0, 10);
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      return true;
    },
    [fromDate, toDate]
  );

  // Newest first; `batches` itself is in the order it is used.
  const filteredBatches = useMemo(() => batches.filter((b) => inDateRange(b.receivedDate)).reverse(), [batches, inDateRange]);

  const filteredRequisitions = useMemo(() => {
    return requisitions.filter((r) => {
      if (reqFilter !== 'ALL' && requisitionStatus(r) !== reqFilter) return false;
      if (reqSiteFilter && (r.group.siteLocation || r.group.orgNode.name) !== reqSiteFilter) return false;
      if (!inDateRange(r.group.workDistribution.distributionDate)) return false;
      return true;
    });
  }, [requisitions, reqFilter, reqSiteFilter, inDateRange]);

  const monthIssues = useMemo(() => {
    return issues.filter((iss) => inDateRange(iss.issueDate));
  }, [issues, inDateRange]);

  const filteredAuditLogs = useMemo(() => {
    return auditLogs.filter((a) => inDateRange(a.timestamp));
  }, [auditLogs, inDateRange]);

  const issuedSiteTotals = useMemo(() => {
    const map = new Map<string, number>();
    for (const iss of monthIssues) {
      if (iss.transfer) continue;
      const site = iss.issuedSite || iss.issuedTo || 'Site';
      map.set(site, (map.get(site) ?? 0) + iss.totalFifoCost);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [monthIssues]);

  function distributeQtyToBatches(totalQty: number, tickedIds: string[], itemBatches: FifoBatch[]) {
    let rem = Math.max(0, totalQty);
    const next: Record<string, string> = {};
    for (const b of itemBatches) {
      if (!tickedIds.includes(b.id) || rem <= 0) continue;
      const take = Math.min(b.qtyRemaining, rem);
      next[b.id] = String(Math.round(take * 1000) / 1000);
      rem = Math.round((rem - take) * 1000) / 1000;
    }
    return next;
  }

  async function submitStockOut(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setOkMsg('');
    const manualAllocs =
      outBatchMode === 'manual' && issueToolId
        ? Object.entries(manualBatchQty)
            .map(([batchId, val]) => ({ batchId, qty: Number(val || 0) }))
            .filter((x) => x.qty > 0)
        : [];
    const manualTotalQty = Math.round(manualAllocs.reduce((s, a) => s + a.qty, 0) * 1000) / 1000;
    const effectiveQty = outBatchMode === 'manual' && manualTotalQty > 0 ? manualTotalQty : Number(issueQty || 0);
    const listToIssue =
      outCart.length > 0
        ? outCart
        : issueToolId && effectiveQty > 0
          ? [{ toolId: issueToolId, name: activeItems.find((x) => x.id === issueToolId)?.name || 'Item', unit: null, qty: effectiveQty }]
          : [];
    if (listToIssue.length === 0) {
      setErr('Select an item and enter quantity > 0.');
      return;
    }
    setBusy(true);
    try {
      let totalIssued = 0;
      let totalCostSum = 0;
      for (const row of listToIssue) {
        const res = await fetch('/api/store/fifo-valuation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'ISSUE_FIFO',
            toolId: row.toolId,
            issueDate,
            issueQty: row.qty,
            batchAllocations: outCart.length === 0 && outBatchMode === 'manual' ? manualAllocs : undefined,
            transferToStoreId: outIssueMode === 'transfer' ? transferDestStoreId : undefined,
            issuedSite: outIssueMode === 'transfer' ? '' : issuedSite.trim(),
            issuedPerson: outIssueMode === 'transfer' ? '' : issuedPerson.trim(),
            purpose,
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          setErr(`${row.name}: ${d.error || 'Failed to issue stock.'}`);
          return;
        }
        totalIssued += 1;
        totalCostSum += Number(d.issueLog?.totalFifoCost || 0);
      }
      setModalMode('none');
      setOutCart([]);
      setIssueQty('');
      setIssuedSite('');
      setIssuedPerson('');
      setPurpose('');
      setOkMsg(
        outIssueMode === 'transfer'
          ? `Transferred ${effectiveQty} item(s) to ${storeUnits.find((s) => s.id === transferDestStoreId)?.name || 'Shared'} (Value: Nu. ${money(totalCostSum)}).`
          : `Issued ${totalIssued} item(s) to ${issuedSite.trim()} (Total Cost: Nu. ${money(totalCostSum)}).`
      );
      await Promise.all([load(), onReload()]);
    } finally {
      setBusy(false);
    }
  }

  async function submitReturnUsed(e: React.FormEvent) {
    e.preventDefault();
    if (!activeReturnIssue) return;
    const origRate = Math.max(0, Number(retItemPrice || activeReturnIssue.avgFifoRate || 0));
    const calcDepPct = Math.min(100, Math.max(0, Number(retDepPct || 0)));
    setErr('');
    setOkMsg('');
    setBusy(true);
    try {
      const res = await fetch('/api/store/fifo-valuation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'RETURN_USED',
          issueId: activeReturnIssue.id,
          returnDate: retDate,
          returnQty: Number(retQty || 0),
          returnStoreId: retStoreId,
          condition: retCondition,
          depreciationPct: calcDepPct,
          originalRate: origRate,
          remarks: retRemarks.trim(),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(d.error || 'Failed to record return.');
        return;
      }
      setModalMode('none');
      setActiveReturnIssue(null);
      setOkMsg(
        `Returned ${retQty} ${activeReturnIssue.unit || 'units'} of ${activeReturnIssue.itemName} (${retCondition}). Site Depreciation Cost: Nu. ${money(d.returnEntry?.depreciationAmount)} · Re-Issue Rate: Nu. ${money(d.returnEntry?.depreciatedUnitRate)} / ${activeReturnIssue.unit || 'unit'}.`
      );
      await Promise.all([load(), onReload()]);
    } finally {
      setBusy(false);
    }
  }

  async function submitItemForm(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setOkMsg('');
    setBusy(true);
    try {
      const payload =
        modalMode === 'edit_item'
          ? { action: 'EDIT_ITEM', id: editItemId, name: itemName, code: itemCode, unit: itemUnit, specification: itemSpec, rate: itemRate, quantity: itemQty, minStock: itemMinStock, orgNodeId: itemOrgNodeId }
          : { action: 'ADD_ITEM', name: itemName, code: itemCode, unit: itemUnit, specification: itemSpec, rate: itemRate, quantity: itemQty, minStock: itemMinStock, orgNodeId: itemOrgNodeId };
      const res = await fetch('/api/store/fifo-valuation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(d.error || 'Failed to save item.');
        return;
      }
      setModalMode('none');
      setOkMsg(modalMode === 'edit_item' ? 'Item updated.' : 'New store item added.');
      await Promise.all([load(), onReload()]);
    } finally {
      setBusy(false);
    }
  }

  function buildExportData() {
    const q = expKeyword.trim().toLowerCase();
    const matchDate = (iso: string) => {
      const d = iso.slice(0, 10);
      if (expFromDate && d < expFromDate) return false;
      if (expToDate && d > expToDate) return false;
      return true;
    };

    const itemRows = activeItems.filter((it) => {
      if (expStoreId === 'SHARED' && it.orgNodeId) return false;
      if (expStoreId && expStoreId !== 'SHARED' && (it.orgNodeId || '') !== expStoreId) return false;
      const list = batchesByTool.get(it.id) || [];
      if (expSupplier && !list.some((b) => b.supplier === expSupplier)) return false;
      const avail = availableOf(it) ?? 0;
      const hasUsed = list.some((b) => b.isUsedReturn && b.qtyRemaining > 0);
      if (expStatus === 'IN_STOCK' && statusOf(it) !== 'IN_STOCK') return false;
      if (expStatus === 'REORDER' && statusOf(it) !== 'ALMOST_LOW') return false;
      if (expStatus === 'LOW' && statusOf(it) !== 'LOW') return false;
      if (expStatus === 'OUT' && statusOf(it) !== 'OUT') return false;
      if (expStatus === 'USED' && !hasUsed) return false;
      if (q && !`${it.name} ${it.code || ''} ${it.orgNode?.name || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const reorderRows = activeItems.filter((it) => {
      if (expStoreId === 'SHARED' && it.orgNodeId) return false;
      if (expStoreId && expStoreId !== 'SHARED' && (it.orgNodeId || '') !== expStoreId) return false;
      const avail = availableOf(it) ?? 0;
      if (!['OUT', 'LOW', 'ALMOST_LOW'].includes(statusOf(it))) return false;
      if (q && !`${it.name} ${it.code || ''} ${it.orgNode?.name || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const reqRows = requisitions.filter((r) => {
      if (!matchDate(r.group.workDistribution.distributionDate)) return false;
      const sLbl = r.group.siteLocation || r.group.orgNode.name;
      if (expSite && sLbl !== expSite) return false;
      if (q && !`${r.tool.name} ${r.tool.code || ''} ${sLbl}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const batchRows = batches.filter((b) => {
      if (!matchDate(b.receivedDate)) return false;
      const itObj = activeItems.find((x) => x.id === b.toolId);
      if (expStoreId === 'SHARED' && itObj?.orgNodeId) return false;
      if (expStoreId && expStoreId !== 'SHARED' && (itObj?.orgNodeId || '') !== expStoreId) return false;
      if (expSupplier && b.supplier !== expSupplier) return false;
      if (expStatus === 'USED' && !b.isUsedReturn) return false;
      if (q && !`${b.itemName} ${b.itemCode || ''} ${b.supplier} ${b.invoiceNo || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const issueRows = issues.filter((iss) => {
      if (!matchDate(iss.issueDate)) return false;
      const itObj = activeItems.find((x) => x.id === iss.toolId);
      if (expStoreId === 'SHARED' && itObj?.orgNodeId) return false;
      if (expStoreId && expStoreId !== 'SHARED' && (itObj?.orgNodeId || '') !== expStoreId) return false;
      const sLbl = iss.issuedSite || iss.issuedTo || '';
      if (expSite && sLbl !== expSite) return false;
      if (q && !`${iss.itemName} ${sLbl} ${iss.issuedPerson || ''} ${iss.purpose || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const auditRows = auditLogs.filter((a) => {
      if (!matchDate(a.timestamp)) return false;
      if (q && !`${a.itemName} ${a.performedBy} ${a.action} ${a.details}`.toLowerCase().includes(q)) return false;
      return true;
    });

    return { itemRows, reorderRows, reqRows, batchRows, issueRows, auditRows };
  }

  /** Totals of what the export holds, not of the whole store. */
  function exportSums(its: StoreItem[], bs: FifoBatch[], iss: FifoIssueLog[]) {
    const sum = <T,>(rows: T[], f: (r: T) => number) => r2(rows.reduce((t, r) => t + f(r), 0));
    return {
      stockValue: sum(its, (it) => (batchesByTool.get(it.id) || []).reduce((t, b) => t + b.qtyRemaining * b.landedUnitRate, 0)),
      totalBst: sum(bs, (b) => b.bstAmount),
      totalTransport: sum(bs, (b) => b.transportCharge),
      totalLoading: sum(bs, (b) => b.loadingCharge),
      totalUnloading: sum(bs, (b) => b.unloadingCharge),
      totalIssuedCost: sum(iss, (x) => (x.transfer ? 0 : x.totalFifoCost)),
    };
  }

  async function exportExcel(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const { itemRows, reorderRows, reqRows, batchRows, issueRows, auditRows } = buildExportData();
    const sums = exportSums(itemRows, batchRows, issueRows);
    const wb = new ExcelJS.Workbook();
    const styleHeader = (ws: ExcelJS.Worksheet) => {
      const row = ws.getRow(1);
      row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF047857' } };
      ws.columns.forEach((c) => { c.width = 18; });
    };

    const sumWs = wb.addWorksheet('Summary');
    sumWs.addRow(['Store & Procurement Report Summary', new Date().toLocaleString()]);
    sumWs.addRow(['Date Filter', `${expFromDate || 'Start'} to ${expToDate || 'Today'}`]);
    sumWs.addRow(['Store Filter', expStoreId === 'SHARED' ? 'Shared' : storeUnits.find((s) => s.id === expStoreId)?.name || 'All Stores']);
    sumWs.addRow(['Total Stock Value (incl. GST & Charges)', sums.stockValue]);
    sumWs.addRow(['Total Bhutan GST', sums.totalBst]);
    sumWs.addRow(['Total Transport + Load/Unload', sums.totalTransport + sums.totalLoading + sums.totalUnloading]);
    sumWs.addRow(['Total Issued Value', sums.totalIssuedCost]);
    sumWs.getColumn(1).width = 36;
    sumWs.getColumn(2).width = 24;
    sumWs.getRow(1).font = { bold: true, size: 13 };

    if (expSheets.items) {
      const ws = wb.addWorksheet('Store_Items');
      ws.addRow(['Item', 'Code', 'Specification', 'Store', 'Status', 'Available Qty', 'Unit', 'Min Stock', 'Active Batches', 'Unit Rate (Nu.)', 'Total Value (Nu.)', 'Suppliers', 'Batch Breakdown']);
      for (const it of itemRows) {
        const list = batchesByTool.get(it.id) || [];
        const avail = availableOf(it) ?? 0;
        const statusStr = STATUS[statusOf(it)].label;
        const fifoVal = list.reduce((s, b) => s + b.qtyRemaining * b.landedUnitRate, 0);
        const oldestRate = list[0]?.landedUnitRate ?? it.rate ?? 0;
        const suppliersStr = Array.from(new Set(list.map((b) => b.supplier).filter(Boolean))).join(', ');
        const batchSummary = list
          .map((b) => `${fmtDate(b.receivedDate)} (${b.supplier}): ${b.qtyRemaining}/${b.qtyReceived} ${b.unit || ''} @ Nu.${money(b.landedUnitRate)}`)
          .join(' | ');
        ws.addRow([it.name, it.code || '', it.specification || '', it.orgNode?.name || 'Shared', statusStr, avail, it.unit || '', it.minStock ?? '', list.length, oldestRate, Number(fifoVal.toFixed(2)), suppliersStr, batchSummary]);
      }
      styleHeader(ws);
    }

    if (expSheets.reorder) {
      const ws = wb.addWorksheet('Low_Reorder_List');
      ws.addRow(['Item', 'Code', 'Store', 'Status', 'Available Qty', 'Unit', 'Min Stock (Low Alert)', 'Unit Rate (Nu.)']);
      for (const it of reorderRows) {
        const avail = availableOf(it) ?? 0;
        const statusStr = STATUS[statusOf(it)].label;
        const list = batchesByTool.get(it.id) || [];
        const oldestRate = list[0]?.landedUnitRate ?? it.rate ?? 0;
        ws.addRow([it.name, it.code || '', it.orgNode?.name || 'Shared', statusStr, avail, it.unit || '', it.minStock ?? '', oldestRate]);
      }
      styleHeader(ws);
    }

    if (expSheets.requisitions) {
      const ws = wb.addWorksheet('Requisitions');
      ws.addRow(['Date', 'Site', 'Department', 'Item', 'Status', 'Requested Qty', 'Issued Qty', 'Returned Qty']);
      for (const r of reqRows) {
        ws.addRow([fmtDate(r.group.workDistribution.distributionDate), r.group.siteLocation || '', r.group.orgNode.name, r.tool.name, requisitionStatus(r), r.quantityRequested, r.quantityIssued ?? 0, r.quantityReturned ?? 0]);
      }
      styleHeader(ws);
    }

    if (expSheets.batches) {
      const ws = wb.addWorksheet('Stock_In_Batches');
      ws.addRow(['Received Date', 'Item', 'Item Code', 'Store', 'Type', 'Condition', 'Depreciation %', 'Supplier', 'Invoice No', 'Qty Remaining', 'Qty Received', 'Unit', 'Base Rate', 'GST %', 'GST Amount', 'Transport', 'Loading', 'Unloading', 'Unit Rate', 'Total Landed Cost', 'Remaining Value', 'Added By']);
      for (const b of batchRows) {
        const itObj = activeItems.find((x) => x.id === b.toolId);
        const remVal = Math.round(b.qtyRemaining * b.landedUnitRate * 100) / 100;
        ws.addRow([fmtDate(b.receivedDate), b.itemName, b.itemCode || '', itObj?.orgNode?.name || 'Shared', b.isUsedReturn ? 'Used Return' : 'Fresh Stock', b.condition || '', b.depreciationPct ?? '', b.supplier, b.invoiceNo || '', b.qtyRemaining, b.qtyReceived, b.unit || itObj?.unit || '', b.baseRate, b.bstPct, b.bstAmount, b.transportCharge, b.loadingCharge, b.unloadingCharge, b.landedUnitRate, b.landedTotal, remVal, b.createdBy]);
      }
      styleHeader(ws);
    }

    if (expSheets.issued) {
      const ws = wb.addWorksheet('Issued_Register');
      ws.addRow(['Issue Date', 'Item', 'Store', 'Site / Destination', 'Person', 'Purpose', 'Qty', 'Unit', 'Avg Rate', 'Total Cost', 'Returned Qty', 'Depreciation Cost', 'Return Stock Value', 'Net Site Cost', 'Batches Used (Date · Supplier · Qty @ Rate)', 'Issued By']);
      for (const iss of issueRows) {
        const itObj = activeItems.find((x) => x.id === iss.toolId);
        const sLbl = iss.issuedSite || iss.issuedTo || '';
        const retQty = Number(iss.returnedQty || 0);
        const totDep = (iss.returns || []).reduce((s, r) => s + r.depreciationAmount, 0);
        const totRetVal = (iss.returns || []).reduce((s, r) => s + r.returnValue, 0);
        const netCost = Math.max(0, Math.round((iss.totalFifoCost - totRetVal) * 100) / 100);
        const allocStr = (iss.allocations || [])
          .map((a) => {
            return `${fmtDate(a.receivedDate)} (${a.supplier || 'Earlier stock'}): ${a.qtyTaken} @ Nu.${money(a.landedUnitRate)} = Nu.${money(a.cost)}`;
          })
          .join(' | ');
        ws.addRow([fmtDate(iss.issueDate), iss.itemName, itObj?.orgNode?.name || 'Shared', sLbl, iss.issuedPerson || '', iss.purpose || '', iss.totalQty, iss.unit || itObj?.unit || '', iss.avgFifoRate, iss.totalFifoCost, retQty, totDep, totRetVal, netCost, allocStr, iss.createdBy]);
      }
      styleHeader(ws);
    }

    if (expSheets.audit) {
      const ws = wb.addWorksheet('Activity_Audit_Log');
      ws.addRow(['Date & Time', 'Action', 'Item', 'Done By', 'Details']);
      for (const a of auditRows) {
        ws.addRow([formatDateTime12h(a.timestamp), a.action, a.itemName, a.performedBy, a.details]);
      }
      styleHeader(ws);
    }

    if (!Object.values(expSheets).some(Boolean)) {
      setErr('Select at least one data section to export.');
      return;
    }

    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `store_report_${today()}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    setModalMode('none');
  }

  function exportPdf() {
    if (!Object.values(expSheets).some(Boolean)) {
      setErr('Select at least one data section to export.');
      return;
    }
    const { itemRows, reorderRows, reqRows, batchRows, issueRows, auditRows } = buildExportData();
    const sums = exportSums(itemRows, batchRows, issueRows);
    const esc = (s: unknown) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const storeLabel = expStoreId === 'SHARED' ? 'Shared' : storeUnits.find((s) => s.id === expStoreId)?.name || 'All Stores';

    let sectionsHtml = '';
    if (expSheets.items) {
      sectionsHtml += `<h3>Store Items &amp; Valuation (${itemRows.length})</h3>
        <table><thead><tr><th>Item</th><th>Code</th><th>Store</th><th>Status</th><th>Avail Qty</th><th>Unit Rate</th><th>Total Value</th><th>Batches</th></tr></thead><tbody>
        ${itemRows.map((it) => {
          const list = batchesByTool.get(it.id) || [];
          const avail = availableOf(it) ?? 0;
          const lvl = stockLevel(it);
                    const statusStr = STATUS[statusOf(it)].label;
          const fifoVal = list.reduce((s, b) => s + b.qtyRemaining * b.landedUnitRate, 0);
          const oldestRate = list[0]?.landedUnitRate ?? it.rate ?? 0;
          return `<tr><td><b>${esc(it.name)}</b></td><td>${esc(it.code || '—')}</td><td>${esc(it.orgNode?.name || 'Shared')}</td><td>${statusStr}</td><td>${esc(qty(avail, it.unit))}</td><td>Nu. ${money(oldestRate)}</td><td><b>Nu. ${money(fifoVal)}</b></td><td>${list.length}</td></tr>`;
        }).join('')}
        </tbody></table>`;
    }
    if (expSheets.reorder) {
      sectionsHtml += `<h3>Low / Reorder Stock List (${reorderRows.length})</h3>
        <table><thead><tr><th>Item</th><th>Code</th><th>Store</th><th>Status</th><th>Available</th><th>Min Stock</th><th>Unit Rate</th></tr></thead><tbody>
        ${reorderRows.map((it) => {
          const avail = availableOf(it) ?? 0;
          const statusStr = STATUS[statusOf(it)].label;
          const list = batchesByTool.get(it.id) || [];
          const oldestRate = list[0]?.landedUnitRate ?? it.rate ?? 0;
          return `<tr><td><b>${esc(it.name)}</b></td><td>${esc(it.code || '—')}</td><td>${esc(it.orgNode?.name || 'Shared')}</td><td>${statusStr}</td><td>${esc(qty(avail, it.unit))}</td><td>${it.minStock ?? '—'}</td><td>Nu. ${money(oldestRate)}</td></tr>`;
        }).join('')}
        </tbody></table>`;
    }
    if (expSheets.batches) {
      sectionsHtml += `<h3>Stock-In Batches (${batchRows.length})</h3>
        <table><thead><tr><th>Date</th><th>Item</th><th>Store</th><th>Type</th><th>Supplier / Inv</th><th>Rem / Rec</th><th>Base</th><th>GST</th><th>Logistics</th><th>Unit Rate</th><th>Rem Value</th></tr></thead><tbody>
        ${batchRows.map((b) => {
          const itObj = activeItems.find((x) => x.id === b.toolId);
          return `<tr><td>${fmtDate(b.receivedDate)}</td><td><b>${esc(b.itemName)}</b></td><td>${esc(itObj?.orgNode?.name || 'Shared')}</td><td>${b.isUsedReturn ? `Used (${esc(b.condition)})` : 'Fresh'}</td><td>${esc(b.supplier)}${b.invoiceNo ? ` (${esc(b.invoiceNo)})` : ''}</td><td>${b.qtyRemaining} / ${b.qtyReceived} ${esc(b.unit || '')}</td><td>Nu. ${money(b.baseRate)}</td><td>${b.bstPct}% (Nu. ${money(b.bstAmount)})</td><td>Nu. ${money(b.transportCharge + b.loadingCharge + b.unloadingCharge)}</td><td>Nu. ${money(b.landedUnitRate)}</td><td><b>Nu. ${money(b.qtyRemaining * b.landedUnitRate)}</b></td></tr>`;
        }).join('')}
        </tbody></table>`;
    }
    if (expSheets.issued) {
      sectionsHtml += `<h3>Issued &amp; Return Register (${issueRows.length})</h3>
        <table><thead><tr><th>Date</th><th>Item</th><th>Store</th><th>Site / Dest</th><th>Qty</th><th>Avg Rate</th><th>Total Cost</th><th>Returned</th><th>Dep Cost</th><th>Net Cost</th></tr></thead><tbody>
        ${issueRows.map((iss) => {
          const itObj = activeItems.find((x) => x.id === iss.toolId);
          const totDep = (iss.returns || []).reduce((s, r) => s + r.depreciationAmount, 0);
          const totRetVal = (iss.returns || []).reduce((s, r) => s + r.returnValue, 0);
          const netCost = Math.max(0, Math.round((iss.totalFifoCost - totRetVal) * 100) / 100);
          return `<tr><td>${fmtDate(iss.issueDate)}</td><td><b>${esc(iss.itemName)}</b></td><td>${esc(itObj?.orgNode?.name || 'Shared')}</td><td>${esc(iss.issuedSite || iss.issuedTo)}</td><td>${esc(qty(iss.totalQty, iss.unit))}</td><td>Nu. ${money(iss.avgFifoRate)}</td><td>Nu. ${money(iss.totalFifoCost)}</td><td>${iss.returnedQty || 0}</td><td>Nu. ${money(totDep)}</td><td><b>Nu. ${money(netCost)}</b></td></tr>`;
        }).join('')}
        </tbody></table>`;
    }
    if (expSheets.requisitions) {
      sectionsHtml += `<h3>Requisitions (${reqRows.length})</h3>
        <table><thead><tr><th>Date</th><th>Site</th><th>Dept</th><th>Item</th><th>Status</th><th>Req</th><th>Issued</th><th>Returned</th></tr></thead><tbody>
        ${reqRows.map((r) => `<tr><td>${fmtDate(r.group.workDistribution.distributionDate)}</td><td>${esc(r.group.siteLocation || '')}</td><td>${esc(r.group.orgNode.name)}</td><td><b>${esc(r.tool.name)}</b></td><td>${requisitionStatus(r)}</td><td>${r.quantityRequested}</td><td>${r.quantityIssued ?? 0}</td><td>${r.quantityReturned ?? 0}</td></tr>`).join('')}
        </tbody></table>`;
    }
    if (expSheets.audit) {
      sectionsHtml += `<h3>Activity &amp; Audit Log (${auditRows.length})</h3>
        <table><thead><tr><th>Date &amp; Time</th><th>Action</th><th>Item</th><th>By</th><th>Details</th></tr></thead><tbody>
        ${auditRows.map((a) => `<tr><td>${esc(formatDateTime12h(a.timestamp))}</td><td>${esc(a.action)}</td><td><b>${esc(a.itemName)}</b></td><td>${esc(a.performedBy)}</td><td>${esc(a.details)}</td></tr>`).join('')}
        </tbody></table>`;
    }

    const win = window.open('', '_blank', 'width=1100,height=780');
    if (!win) {
      setErr('Popup blocked! Allow popups in browser to export PDF.');
      return;
    }
    win.document.write(`<!doctype html><html><head><title>Store Report</title><style>
      @page { size: A4 landscape; margin: 10mm; }
      body { font-family: Arial, sans-serif; color: #0f172a; font-size: 11px; margin: 0; padding: 14px; }
      h1 { margin: 0 0 4px; font-size: 18px; color: #047857; }
      h3 { margin: 14px 0 6px; font-size: 13px; border-bottom: 1.5px solid #047857; padding-bottom: 3px; page-break-after: avoid; }
      .meta { color: #475569; font-size: 11px; margin-bottom: 10px; }
      .kpis { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
      .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 10px; background: #f8fafc; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
      th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: left; }
      th { background: #047857; color: #fff; font-size: 10.5px; }
      tr:nth-child(even) { background: #f8fafc; }
    </style></head><body>
      <h1>Store &amp; Procurement Report</h1>
      <div class="meta">Generated: ${esc(new Date().toLocaleString())} · Store: <b>${esc(storeLabel)}</b> · Period: <b>${esc(expFromDate || 'Start')} to ${esc(expToDate || 'Today')}</b>${expSite ? ` · Site: <b>${esc(expSite)}</b>` : ''}${expSupplier ? ` · Supplier: <b>${esc(expSupplier)}</b>` : ''}</div>
      <div class="kpis">
        <div class="kpi">Stock Value: <b>Nu. ${money(sums.stockValue)}</b></div>
        <div class="kpi">Bhutan GST: <b>Nu. ${money(sums.totalBst)}</b></div>
        <div class="kpi">Logistics: <b>Nu. ${money(sums.totalTransport + sums.totalLoading + sums.totalUnloading)}</b></div>
        <div class="kpi">Issued Value: <b>Nu. ${money(sums.totalIssuedCost)}</b></div>
      </div>
      ${sectionsHtml}
      <script>window.onload = function(){ setTimeout(function(){ window.print(); }, 250); };</script>
    </body></html>`);
    win.document.close();
    setModalMode('none');
  }

  return (
    <section className="card" style={{ border: '1px solid var(--border-strong)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 17 }}>Store Inventory &amp; Stock Management</h2>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setErr('');
              setOkMsg('');
              setToolId('');
              setStockInSearch('');
              setStockInListOpen(false);
              setIsNewItemIn(false);
              setNewInName('');
              setNewInCode('');
              setNewInUnit('');
              setNewInOrgNodeId('');
              setBaseRate('');
              setMinStockIn('');
              setCreateNewBatch(true);
              setTargetBatchId('');
              setInOrgNodeId('');
              setQtyIn('');
              setUnitIn('');
              setSupplier('');
              setInvoiceNo('');
              setTransportCharge('0');
              setLoadingCharge('0');
              setUnloadingCharge('0');
              setModalMode('stock_in');
            }}
          >
            + Stock In
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setErr('');
              setOkMsg('');
              setIssueToolId('');
              setIssueSearch('');
              setIssueListOpen(false);
              setOutStoreFilter('ALL');
              setOutIssueMode('site');
              setTransferDestStoreId('');
              setOutBatchMode('auto');
              setSelectedBatchIds([]);
              setManualBatchQty({});
              setIssueQty('');
              setModalMode('stock_out');
            }}
          >
            - Stock Out
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setErr('');
              setExpFromDate(fromDate);
              setExpToDate(toDate);
              setExpStoreId('');
              setExpSite('');
              setExpSupplier('');
              setExpStatus('ALL');
              setExpKeyword('');
              setModalMode('export_excel');
            }}
          >
            Export Report
          </button>
          {canEditItems && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setErr('');
                setOkMsg('');
                setItemName('');
                setItemCode('');
                setItemUnit('');
                setItemSpec('');
                setItemRate('');
                setItemQty('');
                setItemMinStock('');
                setItemOrgNodeId('');
                setModalMode('add_item');
              }}
            >
              + New Item
            </button>
          )}
          <DateField value={fromDate} onChange={setFromDate} clearable placeholder="From date" />
          <DateField value={toDate} onChange={setToDate} clearable placeholder="To date" />
          {(fromDate || toDate) && (
            <button type="button" className="btn btn-secondary" onClick={() => { setFromDate(''); setToDate(''); }}>
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Clean 4-Card Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginTop: 12 }}>
        <button
          type="button"
          onClick={() => {
            setLedgerTab('items');
            setStockFilter(stockAlertCounts.total > 0 ? 'LOW_OUT' : 'ALL');
          }}
          style={{ padding: 10, borderRadius: 8, background: 'var(--bg-subtle)', border: '1px solid var(--border)', textAlign: 'left', cursor: 'pointer' }}
        >
          <div className="meta">Store Items</div>
          <div style={{ fontSize: 18, fontWeight: 800 }}>
            {activeItems.length}{' '}
            {stockAlertCounts.total > 0 && (
              <span style={{ fontSize: 11.5, fontWeight: 700, color: '#b91c1c' }}>({stockAlertCounts.total} low/out)</span>
            )}
          </div>
        </button>
        <Link
          href="/tool-checkouts/stock-valuation"
          style={{ padding: 10, borderRadius: 8, background: 'var(--bg-subtle)', border: '1px solid var(--border)', textAlign: 'left', textDecoration: 'none', color: 'inherit', display: 'block' }}
        >
          <div className="meta">Stock Value (incl. GST &amp; Charges)</div>
          <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--color-primary-green)' }}>Nu. {money(totals.stockValue)}</div>
          <div className="meta" style={{ fontSize: 11, color: 'var(--color-primary-green)' }}>View detailed page →</div>
        </Link>
        <button
          type="button"
          onClick={() => setLedgerTab('requisitions')}
          style={{
            padding: 10,
            borderRadius: 8,
            background: pendingRequisitions.length > 0 ? '#fffbeb' : 'var(--bg-subtle)',
            border: pendingRequisitions.length > 0 ? '1.5px solid #f59e0b' : '1px solid var(--border)',
            textAlign: 'left',
            cursor: 'pointer',
            position: 'relative',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <span className="meta">Pending Requisitions</span>
            {pendingRequisitions.length > 0 && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: '#dc2626', color: '#fff', fontSize: 10.5, fontWeight: 800, padding: '2px 7px', borderRadius: 99 }}>
                ● {pendingRequisitions.length} New
              </span>
            )}
          </div>
          <div style={{ fontSize: 18, fontWeight: 800, color: pendingRequisitions.length > 0 ? '#b45309' : 'var(--color-primary-green)' }}>
            {pendingRequisitions.length}
          </div>
          {pendingRequisitions[0] && (
            <div className="meta" style={{ fontSize: 10.5, color: '#92400e', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              Latest: {pendingRequisitions[0].tool.name} · {pendingRequisitions[0].group.siteLocation || pendingRequisitions[0].group.orgNode.name}
            </div>
          )}
        </button>
        <button
          type="button"
          onClick={() => { setLedgerTab('history'); setHistoryView('issued'); }}
          style={{ padding: 10, borderRadius: 8, background: 'var(--bg-subtle)', border: '1px solid var(--border)', textAlign: 'left', cursor: 'pointer' }}
        >
          <div className="meta">Total Issued Value</div>
          <div style={{ fontSize: 18, fontWeight: 800, color: '#1d4ed8' }}>Nu. {money(totals.totalIssuedCost)}</div>
        </button>
      </div>

      {err && <p style={{ color: '#b91c1c', fontSize: 12.5, marginTop: 8 }}>{err}</p>}
      {okMsg && <p style={{ color: '#15803d', fontSize: 12.5, marginTop: 8 }}>{okMsg}</p>}

      {/* Advanced Export (Excel & PDF) Modal Popup */}
      {modalMode === 'export_excel' && (() => {
        const preview = buildExportData();
        const counts = {
          items: preview.itemRows.length,
          reorder: preview.reorderRows.length,
          requisitions: preview.reqRows.length,
          batches: preview.batchRows.length,
          issued: preview.issueRows.length,
          audit: preview.auditRows.length,
        };
        const todayIso = today();
        const monthStart = `${todayIso.slice(0, 7)}-01`;
        const d30 = toLocalISODate(new Date(Date.now() - 30 * 86400000));
        return (
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
            onClick={(e) => { if (e.target === e.currentTarget) setModalMode('none'); }}
          >
            <div className="card" style={{ width: '100%', maxWidth: 680, maxHeight: '90vh', overflowY: 'auto', margin: 0, boxShadow: '0 20px 50px rgba(0,0,0,0.3)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
                <h3 style={{ margin: 0 }}>Export Store Report (Excel &amp; PDF)</h3>
                <button type="button" className="icon-btn" onClick={() => setModalMode('none')} title="Close">×</button>
              </div>
              <form onSubmit={exportExcel} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {err && <div style={{ gridColumn: '1 / -1' }}><ErrorCard msg={err} /></div>}
                <div>
                  <label style={{ display: 'block', fontWeight: 700, fontSize: 12, marginBottom: 6, color: '#334155' }}>Quick Report Presets</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <button type="button" className="btn btn-secondary" style={{ padding: '4px 9px', fontSize: 11.5 }} onClick={() => setExpSheets({ items: true, reorder: true, requisitions: true, batches: true, issued: true, audit: true })}>Full Report (All)</button>
                    <button type="button" className="btn btn-secondary" style={{ padding: '4px 9px', fontSize: 11.5 }} onClick={() => setExpSheets({ items: true, reorder: false, requisitions: false, batches: false, issued: false, audit: false })}>Stock &amp; Valuation</button>
                    <button type="button" className="btn btn-secondary" style={{ padding: '4px 9px', fontSize: 11.5 }} onClick={() => setExpSheets({ items: false, reorder: true, requisitions: false, batches: false, issued: false, audit: false })}>Low / Reorder List</button>
                    <button type="button" className="btn btn-secondary" style={{ padding: '4px 9px', fontSize: 11.5 }} onClick={() => setExpSheets({ items: false, reorder: false, requisitions: false, batches: true, issued: false, audit: false })}>GST &amp; Logistics</button>
                    <button type="button" className="btn btn-secondary" style={{ padding: '4px 9px', fontSize: 11.5 }} onClick={() => setExpSheets({ items: false, reorder: false, requisitions: false, batches: false, issued: true, audit: false })}>Issued &amp; Returns</button>
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontWeight: 700, fontSize: 12, marginBottom: 6, color: '#334155' }}>Select Sections to Include</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {([
                      { key: 'items', label: 'Store Items & Valuation' },
                      { key: 'reorder', label: 'Low / Reorder List' },
                      { key: 'batches', label: 'Stock-In Batches (GST & Charges)' },
                      { key: 'issued', label: 'Issued & Return Register' },
                      { key: 'requisitions', label: 'Requisitions' },
                      { key: 'audit', label: 'Activity & Audit Log' },
                    ] as const).map((opt) => (
                      <label
                        key={opt.key}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '6px 10px',
                          borderRadius: 8,
                          border: '1px solid',
                          borderColor: expSheets[opt.key] ? 'var(--color-primary-green)' : 'var(--border)',
                          background: expSheets[opt.key] ? 'var(--green-50)' : 'var(--bg-subtle)',
                          fontSize: 12.5,
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={expSheets[opt.key]}
                          onChange={(e) => setExpSheets({ ...expSheets, [opt.key]: e.target.checked })}
                        />
                        <span>{opt.label}</span>
                        <span className="meta" style={{ fontWeight: 700 }}>({counts[opt.key]})</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                    <label style={{ fontWeight: 700, fontSize: 12, color: '#334155', margin: 0 }}>Date Range</label>
                    <div style={{ display: 'flex', gap: 5 }}>
                      <button type="button" className="btn btn-secondary" style={{ padding: '2px 7px', fontSize: 11 }} onClick={() => { setExpFromDate(''); setExpToDate(''); }}>All Time</button>
                      <button type="button" className="btn btn-secondary" style={{ padding: '2px 7px', fontSize: 11 }} onClick={() => { setExpFromDate(todayIso); setExpToDate(todayIso); }}>Today</button>
                      <button type="button" className="btn btn-secondary" style={{ padding: '2px 7px', fontSize: 11 }} onClick={() => { setExpFromDate(monthStart); setExpToDate(todayIso); }}>This Month</button>
                      <button type="button" className="btn btn-secondary" style={{ padding: '2px 7px', fontSize: 11 }} onClick={() => { setExpFromDate(d30); setExpToDate(todayIso); }}>Last 30 Days</button>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>From Date</label>
                      <DateField value={expFromDate} onChange={setExpFromDate} clearable />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>To Date</label>
                      <DateField value={expToDate} onChange={setExpToDate} clearable />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>Store / Section</label>
                      <select value={expStoreId} onChange={(e) => setExpStoreId(e.target.value)}>
                        <option value="">All Stores</option>
                        <option value="SHARED">Shared</option>
                        {storeUnits.map((su) => (
                          <option key={su.id} value={su.id}>{su.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>Site / Destination</label>
                      <select value={expSite} onChange={(e) => setExpSite(e.target.value)}>
                        <option value="">All Sites</option>
                        {Array.from(new Set([
                          ...requisitions.map((r) => r.group.siteLocation || r.group.orgNode.name),
                          ...issues.map((i) => i.issuedSite || i.issuedTo),
                        ].filter(Boolean))).map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>Supplier</label>
                      <select value={expSupplier} onChange={(e) => setExpSupplier(e.target.value)}>
                        <option value="">All Suppliers</option>
                        {supplierOptions.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>Stock Status</label>
                      <select value={expStatus} onChange={(e) => setExpStatus(e.target.value as typeof expStatus)}>
                        <option value="ALL">All Status</option>
                        <option value="IN_STOCK">In Stock</option>
                        <option value="REORDER">Reorder Soon</option>
                        <option value="LOW">Low Stock</option>
                        <option value="OUT">Out of Stock</option>
                        <option value="USED">Used / Returned Items</option>
                      </select>
                    </div>
                    <div className="field" style={{ marginBottom: 0, gridColumn: '1 / -1' }}>
                      <label>Search Keyword (Item, Code, Invoice, Person)</label>
                      <input placeholder="e.g. cement, invoice no., supplier…" value={expKeyword} onChange={(e) => setExpKeyword(e.target.value)} />
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap', paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setModalMode('none')}>Cancel</button>
                  <button type="button" className="btn btn-secondary" style={{ borderColor: 'var(--color-primary-green)', color: 'var(--color-primary-green)', fontWeight: 600 }} onClick={exportPdf}>
                    Export PDF
                  </button>
                  <button type="submit" className="btn btn-primary">Download Excel (.xlsx)</button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Stock In / Edit Batch Modal Popup */}
      {(modalMode === 'stock_in' || modalMode === 'edit_batch') && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          onClick={(e) => { if (e.target === e.currentTarget) setModalMode('none'); }}
        >
          <div className="card" style={{ width: '100%', maxWidth: 780, maxHeight: '90vh', overflowY: 'auto', margin: 0, boxShadow: '0 20px 50px rgba(0,0,0,0.3)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
              <h3 style={{ margin: 0 }}>{modalMode === 'edit_batch' ? 'Edit Stock-In Batch' : '+ Stock In'}</h3>
              <button type="button" className="icon-btn" onClick={() => setModalMode('none')} title="Close">×</button>
            </div>
            {modalMode === 'stock_in' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                <button
                  type="button"
                  onClick={() => setStockInType('new')}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: stockInType === 'new' ? '1.5px solid var(--color-primary-green)' : '1px solid var(--border-strong)',
                    background: stockInType === 'new' ? 'var(--green-50)' : '#fff',
                    color: stockInType === 'new' ? 'var(--color-primary-green)' : 'var(--text-main)',
                  }}
                >
                  New Purchase (Supplier)
                </button>
                <button
                  type="button"
                  onClick={() => setStockInType('ho_return')}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: stockInType === 'ho_return' ? '1.5px solid #b45309' : '1px solid var(--border-strong)',
                    background: stockInType === 'ho_return' ? '#fffbeb' : '#fff',
                    color: stockInType === 'ho_return' ? '#b45309' : 'var(--text-main)',
                  }}
                >
                  Return from Site
                </button>
              </div>
            )}
            <form onSubmit={submitStockIn} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              {err && <div style={{ gridColumn: '1 / -1' }}><ErrorCard msg={err} /></div>}
              <div className="field" style={{ marginBottom: 0, gridColumn: '1 / -1', position: 'relative' }}>
                {(() => {
                  const sq = stockInSearch.trim().toLowerCase();
                  const matchedIn = activeItems.filter((it) =>
                    !sq ? true : `${it.name} ${it.code || ''} ${it.specification || ''} ${it.unit || ''} ${it.orgNode?.name || ''}`.toLowerCase().includes(sq)
                  );
                  return (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <label style={{ margin: 0 }}>
                          {isNewItemIn ? 'New Store Item Details *' : `Search & Select Store Item * (${matchedIn.length} matched)`}
                        </label>
                        {modalMode !== 'edit_batch' && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsNewItemIn((v) => !v);
                              setStockInListOpen(false);
                              if (!isNewItemIn && stockInSearch.trim()) setNewInName(stockInSearch.trim());
                            }}
                            style={{ background: 'none', border: 0, color: 'var(--color-primary-green)', fontWeight: 700, fontSize: 12, cursor: 'pointer', padding: 0 }}
                          >
                            {isNewItemIn ? '← Select Existing Item' : '+ Create New Item'}
                          </button>
                        )}
                      </div>
                      {isNewItemIn ? (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
                          <input required placeholder="New Item Name *" value={newInName} onChange={(e) => setNewInName(e.target.value)} />
                          <input placeholder="Item Code (optional)" value={newInCode} onChange={(e) => setNewInCode(e.target.value)} />
                          <input list="store-unit-options" placeholder="Unit (e.g. kg, pcs, meters, Nos)" value={newInUnit} onChange={(e) => setNewInUnit(e.target.value)} />
                          <select value={newInOrgNodeId} onChange={(e) => setNewInOrgNodeId(e.target.value)}>
                            <option value="">Shared (all stores)</option>
                            {storeUnits.map((su) => (
                              <option key={su.id} value={su.id}>{su.name}</option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <>
                          <input
                            type="text"
                            required={!toolId}
                            disabled={modalMode === 'edit_batch'}
                            placeholder="Search by item name, code, store, spec, or unit…"
                            value={stockInSearch}
                            onFocus={() => setStockInListOpen(true)}
                            onBlur={() => setTimeout(() => setStockInListOpen(false), 160)}
                            onChange={(e) => {
                              setStockInSearch(e.target.value);
                              setToolId('');
                              setStockInListOpen(true);
                            }}
                          />
                          {stockInListOpen && modalMode !== 'edit_batch' && (
                            <div style={{ position: 'absolute', left: 0, right: 0, top: '100%', marginTop: 4, zIndex: 30, background: '#fff', border: '1px solid var(--border-strong)', borderRadius: 8, maxHeight: 220, overflowY: 'auto', boxShadow: '0 10px 25px rgba(0,0,0,0.18)' }}>
                              {matchedIn.length === 0 ? (
                                <button
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    setNewInName(stockInSearch.trim());
                                    setIsNewItemIn(true);
                                    setStockInListOpen(false);
                                  }}
                                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 0, background: 'var(--green-50)', color: 'var(--color-primary-green)', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}
                                >
                                  + Create new item &quot;{stockInSearch.trim()}&quot;
                                </button>
                              ) : (
                                matchedIn.map((it) => (
                                  <button
                                    key={it.id}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      setToolId(it.id);
                                      setStockInSearch(`${it.name}${it.code ? ` (${it.code})` : ''}`);
                                      setUnitIn(it.unit || '');
                                      setInOrgNodeId(it.orgNodeId || '');
                                      setBaseRate(String(it.rate ?? ''));
                                      setMinStockIn(String(it.minStock ?? ''));
                                      const itemBatches = batchesByTool.get(it.id) || [];
                                      setTargetBatchId(itemBatches[itemBatches.length - 1]?.id || '');
                                      setStockInListOpen(false);
                                    }}
                                    style={{ display: 'flex', justifyContent: 'space-between', width: '100%', textAlign: 'left', padding: '7px 10px', border: 0, borderBottom: '1px solid var(--border)', background: it.id === toolId ? 'var(--green-50)' : '#fff', cursor: 'pointer', fontSize: 12.5 }}
                                  >
                                    <span>
                                      <b>{it.name}</b> {it.code && <span className="meta">({it.code})</span>}
                                      <span className="meta"> · {it.orgNode?.name || 'Shared'}</span>
                                    </span>
                                    <span className="meta">Avail: {qty(availableOf(it) ?? 0, it.unit)}</span>
                                  </button>
                                ))
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </>
                  );
                })()}
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Received Date *</label>
                <DateField value={receivedDate} onChange={(v) => v && setReceivedDate(v)} />
              </div>
              {modalMode === 'stock_in' && !isNewItemIn && (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Store (Stock In To)</label>
                  <select
                    value={inOrgNodeId}
                    onChange={(e) => {
                      const nextOrg = e.target.value;
                      setInOrgNodeId(nextOrg);
                      const sel = activeItems.find((x) => x.id === toolId);
                      if (sel) {
                        const siblings = itemsByNameMap.get(itemKey(sel.name, sel.specification)) || [];
                        const match = siblings.find((x) => (x.orgNodeId || '') === nextOrg);
                        if (match) {
                          setToolId(match.id);
                          setStockInSearch(`${match.name}${match.code ? ` (${match.code})` : ''}`);
                          setUnitIn(match.unit || '');
                          setBaseRate(String(match.rate ?? ''));
                          setMinStockIn(String(match.minStock ?? ''));
                          const mb = batchesByTool.get(match.id) || [];
                          setTargetBatchId(mb[mb.length - 1]?.id || '');
                        }
                      }
                    }}
                  >
                    <option value="">Shared (All Stores)</option>
                    {storeUnits.map((su) => (
                      <option key={su.id} value={su.id}>{su.name}</option>
                    ))}
                  </select>
                </div>
              )}
              {modalMode === 'stock_in' && stockInType === 'ho_return' ? (
                <>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Returned From Site *</label>
                    <input
                      required
                      placeholder="e.g. Punakha Site"
                      value={hoFromSite}
                      onChange={(e) => setHoFromSite(e.target.value)}
                    />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Ref / Remarks</label>
                    <input
                      placeholder="e.g. Site closed, returned to store"
                      value={invoiceNo}
                      onChange={(e) => setInvoiceNo(e.target.value)}
                    />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Item Condition *</label>
                    <select value={hoCondition} onChange={(e) => setHoCondition(e.target.value as any)}>
                      <option value="Good">Good (Reusable)</option>
                      <option value="Used">Used (Normal Wear)</option>
                      <option value="Damaged">Damaged (Needs Repair)</option>
                    </select>
                  </div>
                </>
              ) : (
                <>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Supplier {supplierOptions.length > 0 ? `(${supplierOptions.length} saved)` : ''}</label>
                    <input
                      list="store-supplier-options"
                      placeholder="Select or type supplier…"
                      value={supplier}
                      onChange={(e) => setSupplier(e.target.value)}
                    />
                    <datalist id="store-supplier-options">
                      {supplierOptions.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Bill / Invoice No.</label>
                    <input placeholder="e.g. INV-2026-041" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
                  </div>
                </>
              )}
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Quantity{((isNewItemIn ? newInUnit : unitIn).trim()) ? ` (${(isNewItemIn ? newInUnit : unitIn).trim()})` : ''} *</label>
                <input type="number" step="0.01" min="0.01" required placeholder="e.g. 100" value={qtyIn} onChange={(e) => setQtyIn(e.target.value)} />
              </div>
              {modalMode === 'stock_in' && !isNewItemIn && (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Unit (kg, pcs, meters, etc.)</label>
                  <input
                    list="store-unit-options"
                    placeholder="e.g. kg, pcs, meters, Nos"
                    value={unitIn}
                    onChange={(e) => setUnitIn(e.target.value)}
                  />
                </div>
              )}
              <datalist id="store-unit-options">
                <option value="Nos" />
                <option value="pcs" />
                <option value="kg" />
                <option value="meters" />
                <option value="ft" />
                <option value="bags" />
                <option value="box" />
                <option value="ltr" />
                <option value="set" />
                <option value="roll" />
                <option value="sqft" />
                <option value="sqm" />
                <option value="cum" />
                <option value="ton" />
                <option value="pkt" />
                <option value="pair" />
              </datalist>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>{modalMode === 'stock_in' && stockInType === 'ho_return' ? 'Original Unit Rate (Nu.) *' : 'Base Unit Rate (Nu.) *'}</label>
                <input type="number" step="0.01" min="0" required placeholder="e.g. 420" value={baseRate} onChange={(e) => setBaseRate(e.target.value)} />
              </div>
              {modalMode === 'stock_in' && stockInType === 'ho_return' ? (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Depreciation (%)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    placeholder="e.g. 20"
                    value={hoDepPct}
                    onChange={(e) => setHoDepPct(e.target.value)}
                  />
                </div>
              ) : (
                <>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Bhutan GST (%)</label>
                    <input type="number" step="0.1" min="0" placeholder="e.g. 5" value={bstPct} onChange={(e) => setBstPct(e.target.value)} />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Transportation Charge (Nu.)</label>
                    <input type="number" step="0.01" min="0" value={transportCharge} onChange={(e) => setTransportCharge(e.target.value)} />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Loading Charge (Nu.)</label>
                    <input type="number" step="0.01" min="0" value={loadingCharge} onChange={(e) => setLoadingCharge(e.target.value)} />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Unloading Charge (Nu.)</label>
                    <input type="number" step="0.01" min="0" value={unloadingCharge} onChange={(e) => setUnloadingCharge(e.target.value)} />
                  </div>
                </>
              )}
              {modalMode === 'stock_in' && (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Low Stock Alert At (Min Qty)</label>
                  <input type="number" step="1" min="0" placeholder="e.g. 20" value={minStockIn} onChange={(e) => setMinStockIn(e.target.value)} />
                </div>
              )}
              {modalMode === 'stock_in' && !isNewItemIn && stockInType !== 'ho_return' && (
                <div style={{ gridColumn: '1 / -1', padding: '8px 10px', borderRadius: 8, background: '#f8fafc', border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: '#334155' }}>Batch Option:</span>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => setCreateNewBatch(true)}
                        style={{
                          padding: '5px 10px',
                          fontSize: 12,
                          fontWeight: 600,
                          borderRadius: 6,
                          border: '1px solid',
                          borderColor: createNewBatch ? 'var(--color-primary-green)' : '#cbd5e1',
                          background: createNewBatch ? 'var(--green-50)' : '#fff',
                          color: createNewBatch ? 'var(--color-primary-green)' : '#475569',
                          cursor: 'pointer',
                        }}
                      >
                        Create New Batch
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCreateNewBatch(false);
                          const itemBatches = toolId ? batchesByTool.get(toolId) || [] : [];
                          if (!targetBatchId && itemBatches.length > 0) {
                            setTargetBatchId(itemBatches[itemBatches.length - 1].id);
                          }
                        }}
                        style={{
                          padding: '5px 10px',
                          fontSize: 12,
                          fontWeight: 600,
                          borderRadius: 6,
                          border: '1px solid',
                          borderColor: !createNewBatch ? 'var(--color-primary-green)' : '#cbd5e1',
                          background: !createNewBatch ? 'var(--green-50)' : '#fff',
                          color: !createNewBatch ? 'var(--color-primary-green)' : '#475569',
                          cursor: 'pointer',
                        }}
                      >
                        Restock
                      </button>
                    </div>
                  </div>
                  {!createNewBatch && (() => {
                    if (!toolId) {
                      return (
                        <div className="meta" style={{ marginTop: 6 }}>
                          Select an item above to add into one of its batches.
                        </div>
                      );
                    }
                    const itemBatches = restockable;
                    if (itemBatches.length === 0) {
                      return (
                        <div className="meta" style={{ marginTop: 6 }}>
                          This item has no batch to add to, so a new one is made.
                        </div>
                      );
                    }
                    return (
                      <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <label style={{ fontSize: 12, margin: 0, fontWeight: 600 }}>Add into:</label>
                        <select
                          value={restockId}
                          onChange={(e) => setTargetBatchId(e.target.value)}
                          style={{ flex: 1, minWidth: 220, padding: '5px 8px', fontSize: 12.5 }}
                        >
                          {itemBatches.map((b) => (
                            <option key={b.id} value={b.id}>
                              Batch {fmtDate(b.receivedDate)} · {b.supplier} ({b.qtyRemaining} {b.unit || 'units'} @ Nu. {money(b.landedUnitRate)})
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })()}
                </div>
              )}
              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                {modalMode === 'stock_in' && stockInType === 'ho_return' ? (() => {
                  const dep = Math.min(100, Math.max(0, Number(hoDepPct || 0)));
                  const depUnit = Math.max(0, Math.round(rateNum * (1 - dep / 100) * 100) / 100);
                  const depTotal = Math.round(qtyNum * depUnit * 100) / 100;
                  return (
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: '#b45309' }}>
                      Used Return Value: Nu. {money(depTotal)} <span style={{ fontWeight: 500, color: 'var(--text-muted)' }}>(Nu. {money(depUnit)} / {(isNewItemIn ? newInUnit : unitIn).trim() || 'unit'} after {dep}% dep.)</span>
                    </div>
                  );
                })() : (
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--color-primary-green)' }}>
                    Total Amount: Nu. {money(landedTotal)} <span style={{ fontWeight: 500, color: 'var(--text-muted)' }}>(Nu. {money(landedUnit)} / {(isNewItemIn ? newInUnit : unitIn).trim() || 'unit'})</span>
                  </div>
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setModalMode('none')}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy
                      ? 'Saving…'
                      : modalMode === 'edit_batch'
                        ? 'Update Batch'
                        : stockInType === 'ho_return'
                          ? 'Confirm Used Return'
                          : 'Confirm Stock In'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Out Modal Popup */}
      {modalMode === 'stock_out' && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          onClick={(e) => { if (e.target === e.currentTarget) setModalMode('none'); }}
        >
          <div className="card" style={{ width: '100%', maxWidth: 680, maxHeight: '90vh', overflowY: 'auto', margin: 0, boxShadow: '0 20px 50px rgba(0,0,0,0.3)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
              <h3 style={{ margin: 0 }}>- Stock Out</h3>
              <button type="button" className="icon-btn" onClick={() => setModalMode('none')} title="Close">×</button>
            </div>
            <form onSubmit={submitStockOut} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              {err && <div style={{ gridColumn: '1 / -1' }}><ErrorCard msg={err} /></div>}
              <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: '#334155' }}>Action:</span>
                <button
                  type="button"
                  onClick={() => setOutIssueMode('site')}
                  style={{
                    padding: '5px 12px',
                    fontSize: 12,
                    fontWeight: 600,
                    borderRadius: 6,
                    border: '1px solid',
                    borderColor: outIssueMode === 'site' ? 'var(--color-primary-green)' : '#cbd5e1',
                    background: outIssueMode === 'site' ? 'var(--green-50)' : '#fff',
                    color: outIssueMode === 'site' ? 'var(--color-primary-green)' : '#475569',
                    cursor: 'pointer',
                  }}
                >
                  Issue to Site / Work
                </button>
                <button
                  type="button"
                  onClick={() => setOutIssueMode('transfer')}
                  style={{
                    padding: '5px 12px',
                    fontSize: 12,
                    fontWeight: 600,
                    borderRadius: 6,
                    border: '1px solid',
                    borderColor: outIssueMode === 'transfer' ? 'var(--color-primary-green)' : '#cbd5e1',
                    background: outIssueMode === 'transfer' ? 'var(--green-50)' : '#fff',
                    color: outIssueMode === 'transfer' ? 'var(--color-primary-green)' : '#475569',
                    cursor: 'pointer',
                  }}
                >
                  Transfer to Store
                </button>
              </div>
              {(() => {
                const iq = issueSearch.trim().toLowerCase();
                const matchedIssueItems = activeItems.filter((it) => {
                  if (outStoreFilter !== 'ALL' && (it.orgNode?.name || 'Shared') !== outStoreFilter) return false;
                  return !iq ? true : `${it.name} ${it.code || ''} ${it.specification || ''} ${it.unit || ''} ${it.orgNode?.name || ''}`.toLowerCase().includes(iq);
                });
                return (
                  <>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>Filter by Store</label>
                      <select
                        value={outStoreFilter}
                        onChange={(e) => {
                          setOutStoreFilter(e.target.value);
                          setIssueListOpen(true);
                        }}
                      >
                        <option value="ALL">All Stores</option>
                        <option value="Shared">Shared</option>
                        {storeFilterOptions.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field" style={{ marginBottom: 0, gridColumn: '1 / -1', position: 'relative' }}>
                      <label>Search &amp; Select Item to Issue * {issueToolId ? '(Selected)' : `(${matchedIssueItems.length} matched)`}</label>
                      <input
                        type="text"
                        required={!issueToolId}
                        placeholder="Advance search by name, code, store, spec, or unit…"
                        value={issueSearch}
                        onFocus={() => setIssueListOpen(true)}
                        onBlur={() => setTimeout(() => setIssueListOpen(false), 160)}
                        onChange={(e) => {
                          setIssueSearch(e.target.value);
                          setIssueToolId('');
                          setManualBatchQty({});
                          setIssueListOpen(true);
                        }}
                      />
                      {issueListOpen && (
                        <div style={{ position: 'absolute', left: 0, right: 0, top: '100%', marginTop: 4, zIndex: 30, background: '#fff', border: '1px solid var(--border-strong)', borderRadius: 8, maxHeight: 220, overflowY: 'auto', boxShadow: '0 10px 25px rgba(0,0,0,0.18)' }}>
                          {matchedIssueItems.length === 0 ? (
                            <div style={{ padding: '8px 10px', fontSize: 12, color: 'var(--text-muted)' }}>No matching item found</div>
                          ) : (
                            matchedIssueItems.map((it) => {
                              const itemB = batchesByTool.get(it.id) || [];
                              const usedAvail = itemB.filter((b) => b.isUsedReturn && b.qtyRemaining > 0).reduce((s, b) => s + b.qtyRemaining, 0);
                              const avail = availableOf(it) ?? 0;
                              return (
                                <button
                                  key={it.id}
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    setIssueToolId(it.id);
                                    setSelectedBatchIds([]);
                                    setManualBatchQty({});
                                    setIssueSearch(`${it.name}${it.code ? ` (${it.code})` : ''} [${it.orgNode?.name || 'Shared'}] — Avail: ${avail} ${it.unit || ''}`);
                                    setIssueListOpen(false);
                                  }}
                                  style={{ display: 'flex', justifyContent: 'space-between', width: '100%', textAlign: 'left', padding: '7px 10px', border: 0, borderBottom: '1px solid var(--border)', background: it.id === issueToolId ? 'var(--green-50)' : '#fff', cursor: 'pointer', fontSize: 12.5 }}
                                >
                                  <span>
                                    <b>{it.name}</b> {it.code && <span className="meta">({it.code})</span>}
                                    <span className="meta"> · {it.orgNode?.name || 'Shared'}{it.specification ? ` · ${it.specification}` : ''}</span>
                                    {usedAvail > 0 && (
                                      <span style={{ marginLeft: 6, padding: '1px 6px', borderRadius: 999, background: '#fef3c7', color: '#92400e', fontSize: 10.5, fontWeight: 700 }}>
                                        USED ({qty(usedAvail, it.unit)})
                                      </span>
                                    )}
                                  </span>
                                  <span style={{ fontWeight: 700, color: avail > 0 ? 'var(--color-primary-green)' : '#b91c1c' }}>
                                    Avail: {avail} {it.unit || ''}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  </>
                );
              })()}
              {(() => {
                const selectedOutItem = activeItems.find((x) => x.id === issueToolId);
                const itemBal = selectedOutItem ? (availableOf(selectedOutItem) ?? 0) : 0;
                const displayBal = Math.max(0, itemBal);
                const outNum = Number(issueQty || 0);
                const afterBal = Math.max(0, Math.round((displayBal - outNum) * 1000) / 1000);
                if (!selectedOutItem) return null;
                return (
                  <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, padding: '8px 10px', borderRadius: 8, background: '#f8fafc', border: '1px solid var(--border)', fontSize: 12.5 }}>
                    <span>
                      From Store: <b>{selectedOutItem.orgNode?.name || 'Shared'}</b> · Current Balance: <b style={{ color: displayBal > 0 ? 'var(--color-primary-green)' : '#b91c1c' }}>{qty(displayBal, selectedOutItem.unit)}</b>
                    </span>
                    {outNum > 0 && (
                      <span>
                        Remaining After Out: <b>{qty(afterBal, selectedOutItem.unit)}</b>
                      </span>
                    )}
                  </div>
                );
              })()}
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Out Date *</label>
                <DateField value={issueDate} onChange={(v) => v && setIssueDate(v)} />
              </div>
              {(() => {
                const selectedOutItem = activeItems.find((x) => x.id === issueToolId);
                return (
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Out Qty{selectedOutItem?.unit ? ` (${selectedOutItem.unit})` : ''} *</label>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        max={(selectedOutItem && availableOf(selectedOutItem)) || undefined}
                        required
                        placeholder="e.g. 15"
                        value={issueQty}
                        onChange={(e) => {
                          const val = e.target.value;
                          setIssueQty(val);
                          if (outBatchMode === 'manual' && selectedBatchIds.length > 0 && issueToolId) {
                            const itemBatches = (batchesByTool.get(issueToolId) || []).filter((b) => b.qtyRemaining > 0);
                            setManualBatchQty(distributeQtyToBatches(Number(val || 0), selectedBatchIds, itemBatches));
                          }
                        }}
                        style={{ flex: 1 }}
                      />
                      {selectedOutItem?.unit && (
                        <span style={{ padding: '6px 10px', borderRadius: 6, background: '#f1f5f9', border: '1px solid var(--border)', fontSize: 12, fontWeight: 600, color: '#334155', whiteSpace: 'nowrap' }}>
                          {selectedOutItem.unit}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })()}
              {outIssueMode === 'transfer' ? (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Transfer To Store *</label>
                  <select value={transferDestStoreId} onChange={(e) => setTransferDestStoreId(e.target.value)}>
                    <option value="">Shared (All Stores)</option>
                    {storeUnits.map((su) => (
                      <option key={su.id} value={su.id}>{su.name}</option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Issued To Site *</label>
                    <input list="store-site-suggestions" required placeholder="e.g. VCSC-2 Block A" value={issuedSite} onChange={(e) => setIssuedSite(e.target.value)} />
                    <datalist id="store-site-suggestions">
                      {siteSuggestions.map((s) => <option key={s} value={s} />)}
                    </datalist>
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Issued To Person</label>
                    <input placeholder="Name" value={issuedPerson} onChange={(e) => setIssuedPerson(e.target.value)} />
                  </div>
                </>
              )}
              <div className="field" style={{ marginBottom: 0 }}>
                <label>{outIssueMode === 'transfer' ? 'Transfer Remarks' : 'Purpose / Remarks'}</label>
                <input placeholder={outIssueMode === 'transfer' ? 'e.g. Shifting stock to Workshop' : 'e.g. Slab concreting'} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
              </div>
              {(() => {
                const selectedOutItem = activeItems.find((x) => x.id === issueToolId);
                const itemBatches = (batchesByTool.get(issueToolId) || []).filter((b) => b.qtyRemaining > 0);
                const batchSum = itemBatches.reduce((s, b) => s + b.qtyRemaining, 0);
                const itemAvail = selectedOutItem ? (availableOf(selectedOutItem) ?? 0) : 0;
                const openingBal = Math.max(0, Math.round((itemAvail - batchSum) * 1000) / 1000);
                if (!issueToolId || (itemBatches.length === 0 && openingBal <= 0)) return null;
                return (
                  <div style={{ gridColumn: '1 / -1', padding: '10px 12px', borderRadius: 8, background: '#f8fafc', border: '1px solid var(--border)', fontSize: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                      <span style={{ fontWeight: 700, color: '#334155' }}>
                        Batch Selection &amp; Price ({itemBatches.length} batch{itemBatches.length === 1 ? '' : 'es'}{openingBal > 0 ? ' + Earlier Stock' : ''})
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => setOutBatchMode('auto')}
                          style={{
                            padding: '4px 9px',
                            fontSize: 11.5,
                            fontWeight: 600,
                            borderRadius: 6,
                            border: '1px solid',
                            borderColor: outBatchMode === 'auto' ? 'var(--color-primary-green)' : '#cbd5e1',
                            background: outBatchMode === 'auto' ? 'var(--green-50)' : '#fff',
                            color: outBatchMode === 'auto' ? 'var(--color-primary-green)' : '#475569',
                            cursor: 'pointer',
                          }}
                        >
                          Auto
                        </button>
                        <button
                          type="button"
                          onClick={() => setOutBatchMode('manual')}
                          style={{
                            padding: '4px 9px',
                            fontSize: 11.5,
                            fontWeight: 600,
                            borderRadius: 6,
                            border: '1px solid',
                            borderColor: outBatchMode === 'manual' ? 'var(--color-primary-green)' : '#cbd5e1',
                            background: outBatchMode === 'manual' ? 'var(--green-50)' : '#fff',
                            color: outBatchMode === 'manual' ? 'var(--color-primary-green)' : '#475569',
                            cursor: 'pointer',
                          }}
                        >
                          Choose Batch
                        </button>
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {openingBal > 0 && selectedOutItem && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: '6px 8px', borderRadius: 6, background: '#fff', border: '1px dashed #cbd5e1' }}>
                          <div>
                            <b>Earlier Stock</b>
                            <div className="meta">
                              Avail: <b>{qty(openingBal, selectedOutItem.unit)}</b> · Rate: <b>Nu. {money(selectedOutItem.rate ?? 0)} / {selectedOutItem.unit || 'unit'}</b>
                            </div>
                          </div>
                          <span className="meta">Opening balance</span>
                        </div>
                      )}
                      {itemBatches.map((b) => {
                        const isTicked = selectedBatchIds.includes(b.id);
                        const autoTake = fifoPreview.breakdown.find((x) => x.batch.id === b.id)?.take || 0;
                        const manTake = Number(manualBatchQty[b.id] || 0);
                        const activeTake = outBatchMode === 'manual' ? manTake : autoTake;
                        const rowCost = Math.round(activeTake * b.landedUnitRate * 100) / 100;
                        return (
                          <div
                            key={b.id}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: 8,
                              padding: '6px 8px',
                              borderRadius: 6,
                              background: outBatchMode === 'manual' && isTicked ? 'var(--green-50)' : '#fff',
                              border: '1px solid',
                              borderColor: outBatchMode === 'manual' && isTicked ? 'var(--color-primary-green)' : 'var(--border)',
                            }}
                          >
                            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', margin: 0, flex: 1 }}>
                              <input
                                type="checkbox"
                                checked={outBatchMode === 'manual' ? isTicked : autoTake > 0}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setOutBatchMode('manual');
                                  const nextIds = checked
                                    ? Array.from(new Set([...selectedBatchIds, b.id]))
                                    : selectedBatchIds.filter((id) => id !== b.id);
                                  setSelectedBatchIds(nextIds);
                                  const reqQty = Number(issueQty || 0);
                                  if (reqQty > 0) {
                                    setManualBatchQty(distributeQtyToBatches(reqQty, nextIds, itemBatches));
                                  } else if (!checked) {
                                    const copy = { ...manualBatchQty };
                                    delete copy[b.id];
                                    setManualBatchQty(copy);
                                  }
                                }}
                                style={{ marginTop: 3, cursor: 'pointer' }}
                              />
                              <div>
                                <b>{fmtDate(b.receivedDate)}</b> · {b.supplier}{b.invoiceNo ? ` (${b.invoiceNo})` : ''}
                                {b.isUsedReturn && (
                                  <span style={{ marginLeft: 6, padding: '1px 6px', borderRadius: 999, background: '#fef3c7', color: '#92400e', fontSize: 10.5, fontWeight: 700 }}>
                                    USED · {b.condition || 'Used'} (-{b.depreciationPct ?? 0}%)
                                  </span>
                                )}
                                <div className="meta">
                                  Avail: <b>{qty(b.qtyRemaining, b.unit)}</b> (out of {qty(b.qtyReceived, b.unit)}) · Rate: <b>Nu. {money(b.landedUnitRate)} / {b.unit || 'unit'}</b>
                                  {b.isUsedReturn && b.originalRate != null && ` (Orig: Nu. ${money(b.originalRate)})`}
                                </div>
                              </div>
                            </label>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              {outBatchMode === 'manual' ? (
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  max={b.qtyRemaining}
                                  placeholder="0"
                                  value={manualBatchQty[b.id] ?? ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    const num = Number(val || 0);
                                    const nextIds = num > 0
                                      ? Array.from(new Set([...selectedBatchIds, b.id]))
                                      : selectedBatchIds.filter((id) => id !== b.id);
                                    setSelectedBatchIds(nextIds);
                                    const nextMap = { ...manualBatchQty, [b.id]: val };
                                    setManualBatchQty(nextMap);
                                    const sum = Object.values(nextMap).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
                                    setIssueQty(sum > 0 ? String(Math.round(sum * 1000) / 1000) : '');
                                  }}
                                  style={{ width: 84, padding: '4px 6px', fontSize: 12 }}
                                />
                              ) : (
                                <span style={{ fontWeight: 600, color: activeTake > 0 ? 'var(--color-primary-green)' : 'var(--text-muted)' }}>
                                  Out: {qty(activeTake, b.unit)}
                                </span>
                              )}
                              <span style={{ minWidth: 85, textAlign: 'right', fontWeight: 700, color: rowCost > 0 ? 'var(--color-primary-green)' : 'var(--text-muted)' }}>
                                Nu. {money(rowCost)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
              {fifoPreview.totalCost > 0 && (
                <div style={{ gridColumn: '1 / -1', fontSize: 13.5, fontWeight: 700, color: 'var(--color-primary-green)' }}>
                  Total Issue Cost: Nu. {money(fifoPreview.totalCost)}
                </div>
              )}
              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setModalMode('none')}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : 'Confirm Stock Out'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Requisition Issue Confirmation Modal Popup */}
      {modalMode === 'issue_req' && activeReq && (() => {
        const it = activeItems.find((x) => x.id === activeReq.tool.id);
        const stockAvail = availableFor(activeReq, it);
        const reqQtyNum = Number(reqIssueQty || 0);
        const batchList = batchesByTool.get(activeReq.tool.id) || [];
        let rem = reqQtyNum;
        let estCost = 0;
        for (const b of batchList) {
          if (rem <= 0) break;
          const take = Math.min(b.qtyRemaining, rem);
          estCost += take * b.landedUnitRate;
          rem = Math.round((rem - take) * 1000) / 1000;
        }
        return (
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
            onClick={(e) => { if (e.target === e.currentTarget) setModalMode('none'); }}
          >
            <div className="card" style={{ width: '100%', maxWidth: 620, margin: 0, boxShadow: '0 20px 50px rgba(0,0,0,0.3)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
                <h3 style={{ margin: 0 }}>Confirm Requisition Issue</h3>
                <button type="button" className="icon-btn" onClick={() => setModalMode('none')} title="Close">×</button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8, padding: 10, borderRadius: 8, background: 'var(--bg-subtle)', border: '1px solid var(--border)', marginBottom: 10, fontSize: 12.5 }}>
                <div><span className="meta">Item:</span><br /><b>{activeReq.tool.name}</b> {activeReq.tool.code ? `(${activeReq.tool.code})` : ''}</div>
                <div><span className="meta">Requisition Date:</span><br /><b>{fmtDate(activeReq.group.workDistribution.distributionDate)}</b></div>
                <div><span className="meta">Site &amp; Dept:</span><br /><b>{activeReq.group.siteLocation || '—'}</b> ({activeReq.group.orgNode.name})</div>
                <div><span className="meta">Requested Qty:</span><br /><b>{qty(activeReq.quantityRequested, activeReq.tool.unit)}</b></div>
                <div><span className="meta">Available in Store:</span><br /><b style={{ color: (stockAvail ?? 0) > 0 ? 'var(--color-primary-green)' : '#b91c1c' }}>{qty(stockAvail, activeReq.tool.unit)}</b></div>
              </div>
              {batchList[0] && (
                <div style={{ padding: 10, borderRadius: 8, background: '#f8fafc', border: '1px solid var(--border)', marginBottom: 12, fontSize: 12 }}>
                  <b>Stock Batch Details (Price, Supplier &amp; GST):</b>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 6, marginTop: 4 }}>
                    <div><span className="meta">Received On:</span> <b>{fmtDate(batchList[0].receivedDate)}</b></div>
                    <div><span className="meta">Supplier:</span> <b>{batchList[0].supplier}</b>{batchList[0].invoiceNo ? ` (${batchList[0].invoiceNo})` : ''}</div>
                    <div><span className="meta">Base Price:</span> <b>Nu. {money(batchList[0].baseRate)}</b></div>
                    <div><span className="meta">Bhutan GST:</span> <b>{batchList[0].bstPct}%</b> (Nu. {money(batchList[0].bstAmount)})</div>
                    <div><span className="meta">Transport:</span> <b>Nu. {money(batchList[0].transportCharge)}</b></div>
                    <div><span className="meta">Loading / Unloading:</span> <b>Nu. {money(batchList[0].loadingCharge)} / {money(batchList[0].unloadingCharge)}</b></div>
                    <div><span className="meta">Unit Rate:</span> <b style={{ color: 'var(--color-primary-green)' }}>Nu. {money(batchList[0].landedUnitRate)}</b></div>
                  </div>
                </div>
              )}
              <form onSubmit={confirmRequisitionIssue} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Qty to Issue *</label>
                  <input type="number" step="1" min="1" max={stockAvail ?? undefined} required value={reqIssueQty} onChange={(e) => setReqIssueQty(e.target.value)} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Issued To Site *</label>
                  <input required placeholder="e.g. VCSC-2 Block A" value={reqIssuedSite} onChange={(e) => setReqIssuedSite(e.target.value)} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Issued To Person</label>
                  <input placeholder="Name" value={reqIssuedPerson} onChange={(e) => setReqIssuedPerson(e.target.value)} />
                </div>
                <div className="field" style={{ marginBottom: 0, gridColumn: '1 / -1' }}>
                  <label>Purpose / Remarks</label>
                  <input value={reqPurpose} onChange={(e) => setReqPurpose(e.target.value)} />
                </div>
                {estCost > 0 && (
                  <div style={{ gridColumn: '1 / -1', fontSize: 13, fontWeight: 700, color: 'var(--color-primary-green)' }}>
                    Estimated Issue Cost: Nu. {money(estCost)}
                  </div>
                )}
                <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setModalMode('none')}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Issuing…' : 'Confirm & Issue'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Add / Edit Item Modal Popup */}
      {(modalMode === 'add_item' || modalMode === 'edit_item') && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          onClick={(e) => { if (e.target === e.currentTarget) setModalMode('none'); }}
        >
          <div className="card" style={{ width: '100%', maxWidth: 560, margin: 0, boxShadow: '0 20px 50px rgba(0,0,0,0.3)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
              <h3 style={{ margin: 0 }}>{modalMode === 'edit_item' ? 'Edit Store Item' : '+ Add New Store Item'}</h3>
              <button type="button" className="icon-btn" onClick={() => setModalMode('none')} title="Close">×</button>
            </div>
            <form onSubmit={submitItemForm} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Item Name *</label>
                <input required placeholder="e.g. OPC Cement" value={itemName} onChange={(e) => setItemName(e.target.value)} />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Item Code</label>
                <input placeholder="e.g. CEM-001" value={itemCode} onChange={(e) => setItemCode(e.target.value)} />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Store / Section</label>
                <select value={itemOrgNodeId} onChange={(e) => setItemOrgNodeId(e.target.value)}>
                  <option value="">Shared (all stores)</option>
                  {storeUnits.map((su) => (
                    <option key={su.id} value={su.id}>{su.name}</option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Unit</label>
                <input placeholder="e.g. bags, Nos., MT" value={itemUnit} onChange={(e) => setItemUnit(e.target.value)} />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Total Quantity (incl. issued out)</label>
                <input type="number" min="0" step="0.01" placeholder="e.g. 100" value={itemQty} onChange={(e) => setItemQty(e.target.value)} />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Unit Rate (Nu.)</label>
                <input type="number" min="0" step="0.01" placeholder="e.g. 450" value={itemRate} onChange={(e) => setItemRate(e.target.value)} />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Low Stock Alert (Min Qty)</label>
                <input type="number" min="0" step="1" placeholder="e.g. 20" value={itemMinStock} onChange={(e) => setItemMinStock(e.target.value)} />
              </div>
              <div className="field" style={{ marginBottom: 0, gridColumn: '1 / -1' }}>
                <label>Specification</label>
                <input placeholder="Size / grade / details" value={itemSpec} onChange={(e) => setItemSpec(e.target.value)} />
              </div>
              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setModalMode('none')}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : modalMode === 'edit_item' ? 'Save Changes' : 'Add Item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Clean 4-Tab Navigation inside Store Section */}
      <div style={{ marginTop: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={ledgerTab === 'items' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setLedgerTab('items')}>
            Items ({filteredItems.length})
          </button>
          <button type="button" className={ledgerTab === 'requisitions' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setLedgerTab('requisitions')} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            Requisitions
            {pendingRequisitions.length > 0 && (
              <span style={{ background: '#dc2626', color: '#fff', fontSize: 11, fontWeight: 800, padding: '1px 7px', borderRadius: 99 }}>
                {pendingRequisitions.length}
              </span>
            )}
          </button>
          <button type="button" className={ledgerTab === 'batches' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setLedgerTab('batches')}>
            Stock-In ({filteredBatches.length})
          </button>
          <button type="button" className={ledgerTab === 'history' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setLedgerTab('history')}>
            Issued &amp; Audit ({monthIssues.length + filteredAuditLogs.length})
          </button>
        </div>
        {ledgerTab === 'items' && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {(['ALL', 'IN_STOCK', 'LOW_OUT'] as const).map((f) => (
              <button
                key={f}
                type="button"
                className={stockFilter === f ? 'btn btn-primary' : 'btn btn-secondary'}
                style={{ padding: '4px 9px', fontSize: 11.5 }}
                onClick={() => setStockFilter(f)}
              >
                {f === 'ALL' ? 'All' : f === 'IN_STOCK' ? 'In Stock' : 'Low / Out'}
              </button>
            ))}
            <input
              type="text"
              placeholder="Search store items…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ maxWidth: 200 }}
            />
            <div style={{ display: 'inline-flex', border: '1px solid var(--border-strong)', borderRadius: 6, overflow: 'hidden' }}>
              <button
                type="button"
                onClick={() => setItemsViewMode('list')}
                style={{
                  padding: '4px 10px',
                  fontSize: 11.5,
                  fontWeight: 600,
                  border: 0,
                  background: itemsViewMode === 'list' ? 'var(--color-primary-green)' : '#fff',
                  color: itemsViewMode === 'list' ? '#fff' : '#334155',
                  cursor: 'pointer',
                }}
              >
                List
              </button>
              <button
                type="button"
                onClick={() => setItemsViewMode('card')}
                style={{
                  padding: '4px 10px',
                  fontSize: 11.5,
                  fontWeight: 600,
                  border: 0,
                  borderLeft: '1px solid var(--border-strong)',
                  background: itemsViewMode === 'card' ? 'var(--color-primary-green)' : '#fff',
                  color: itemsViewMode === 'card' ? '#fff' : '#334155',
                  cursor: 'pointer',
                }}
              >
                Card
              </button>
            </div>
          </div>
        )}
      </div>

      {ledgerTab === 'items' && itemsViewMode === 'list' && (
        <div style={{ overflowX: 'auto', marginTop: 10 }}>
          <table className="plan-table">
            <thead>
              <tr style={{ background: '#f8fafc', borderBottom: '1px solid var(--border)' }}>
                <th style={{ padding: '7px 5px' }}>
                  <input
                    type="text"
                    placeholder="Item (Search…)"
                    value={colItemFilter}
                    onChange={(e) => setColItemFilter(e.target.value)}
                    style={{ width: '100%', minWidth: 130, padding: '6px 8px', fontSize: 12.5, fontWeight: 600, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff' }}
                  />
                </th>
                <th style={{ padding: '7px 5px' }}>
                  <select
                    value={colStoreFilter}
                    onChange={(e) => setColStoreFilter(e.target.value)}
                    style={{ width: '100%', minWidth: 96, padding: '6px 5px', fontSize: 12.5, fontWeight: 600, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff' }}
                  >
                    <option value="ALL">Store (All)</option>
                    <option value="Shared">Shared</option>
                    {storeFilterOptions.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </th>
                <th style={{ padding: '7px 5px' }}>
                  <select
                    value={colStatusFilter}
                    onChange={(e) => setColStatusFilter(e.target.value as 'ALL' | 'IN_STOCK' | 'ALMOST_LOW' | 'LOW' | 'OUT')}
                    style={{ width: '100%', minWidth: 92, padding: '6px 5px', fontSize: 12.5, fontWeight: 600, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff' }}
                  >
                    <option value="ALL">Status (All)</option>
                    <option value="IN_STOCK">In Stock</option>
                    <option value="ALMOST_LOW">Reorder Soon</option>
                    <option value="LOW">Low Stock</option>
                    <option value="OUT">Out of Stock</option>
                  </select>
                </th>
                <th style={{ padding: '7px 5px' }}>
                  <select
                    value={colAvailFilter}
                    onChange={(e) => setColAvailFilter(e.target.value as 'ALL' | 'GT0' | 'EQ0')}
                    style={{ width: '100%', minWidth: 96, padding: '6px 5px', fontSize: 12.5, fontWeight: 600, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff' }}
                  >
                    <option value="ALL">Stock Avail.</option>
                    <option value="GT0">Available</option>
                    <option value="EQ0">Empty (0)</option>
                  </select>
                </th>
                <th style={{ padding: '7px 5px' }}>
                  <select
                    value={colAlertFilter}
                    onChange={(e) => setColAlertFilter(e.target.value as 'ALL' | 'SET' | 'UNSET')}
                    style={{ width: '100%', minWidth: 90, padding: '6px 5px', fontSize: 12.5, fontWeight: 600, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff' }}
                  >
                    <option value="ALL">Low Alert</option>
                    <option value="SET">Alert Set</option>
                    <option value="UNSET">Not Set</option>
                  </select>
                </th>
                <th style={{ padding: '7px 5px' }}>
                  <select
                    value={colBatchesFilter}
                    onChange={(e) => setColBatchesFilter(e.target.value as 'ALL' | 'HAS' | 'NONE')}
                    style={{ width: '100%', minWidth: 86, padding: '6px 5px', fontSize: 12.5, fontWeight: 600, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff' }}
                  >
                    <option value="ALL">Batches</option>
                    <option value="HAS">Has Batches</option>
                    <option value="NONE">No Batches</option>
                  </select>
                </th>
                <th style={{ padding: '7px 5px' }}>
                  <select
                    value={colRateFilter}
                    onChange={(e) => setColRateFilter(e.target.value as 'ALL' | 'GT0' | 'EQ0')}
                    style={{ width: '100%', minWidth: 88, padding: '6px 5px', fontSize: 12.5, fontWeight: 600, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff' }}
                  >
                    <option value="ALL">Unit Rate</option>
                    <option value="GT0">Rate Added</option>
                    <option value="EQ0">No Rate (0)</option>
                  </select>
                </th>
                <th style={{ padding: '7px 5px' }}>
                  <select
                    value={colValueFilter}
                    onChange={(e) => setColValueFilter(e.target.value as 'ALL' | 'GT0' | 'EQ0')}
                    style={{ width: '100%', minWidth: 92, padding: '6px 5px', fontSize: 12.5, fontWeight: 600, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff' }}
                  >
                    <option value="ALL">Total Value</option>
                    <option value="GT0">Has Value</option>
                    <option value="EQ0">Zero (0)</option>
                  </select>
                </th>
                <th style={{ padding: '7px 5px', whiteSpace: 'nowrap' }}>
                  <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                    <select
                      value={colSort}
                      onChange={(e) => setColSort(e.target.value as typeof colSort)}
                      style={{ minWidth: 108, padding: '6px 5px', fontSize: 12.5, fontWeight: 600, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff' }}
                    >
                      <option value="DEFAULT">Actions / Sort</option>
                      <option value="ITEM_ASC">Item Name (A–Z)</option>
                      <option value="AVAIL_DESC">Stock (High–Low)</option>
                      <option value="AVAIL_ASC">Stock (Low–High)</option>
                      <option value="BATCH_DESC">Most Batches</option>
                      <option value="RATE_DESC">Rate (High–Low)</option>
                      <option value="VAL_DESC">Value (High–Low)</option>
                    </select>
                    {hasColFilters && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={resetColFilters}
                        style={{ padding: '5px 8px', fontSize: 12 }}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map((it) => {
                const list = batchesByTool.get(it.id) || [];
                const fifoQty = list.reduce((s, b) => s + b.qtyRemaining, 0);
                const fifoVal = list.reduce((s, b) => s + b.qtyRemaining * b.landedUnitRate, 0);
                const oldestRate = list[0]?.landedUnitRate ?? it.rate ?? 0;
                const avail = availableOf(it) ?? 0;
                const rowStyle = { background: STATUS[statusOf(it)].row };
                const badgeStyle = STATUS[statusOf(it)].badge;
                const statusLabel = STATUS[statusOf(it)].label;
                const usedQty = list.filter((b) => b.isUsedReturn && b.qtyRemaining > 0).reduce((s, b) => s + b.qtyRemaining, 0);
                return (
                  <tr key={it.id} style={rowStyle}>
                    <td>
                      <b>{it.name}</b>
                      {it.code && <span className="meta"> · {it.code}</span>}
                      {usedQty > 0 && (
                        <span style={{ marginLeft: 6, padding: '1px 6px', borderRadius: 999, background: '#fef3c7', color: '#92400e', fontSize: 10.5, fontWeight: 700 }}>
                          USED ({qty(usedQty, it.unit)})
                        </span>
                      )}
                    </td>
                    <td>{it.orgNode?.name || 'Shared'}</td>
                    <td>
                      <span className="tag" style={{ ...badgeStyle, fontWeight: 700 }}>
                        {statusLabel}
                      </span>
                    </td>
                    <td>{qty(avail, it.unit)}</td>
                    <td>{it.minStock != null ? it.minStock : '—'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {list.length > 0 ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setDetailItemId(it.id);
                              setModalMode('item_details');
                            }}
                            style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer', color: 'var(--color-primary-green)', fontWeight: 600, whiteSpace: 'nowrap' }}
                            title="View all batches, rates, suppliers & store breakdown"
                          >
                            {list.length} Batch{list.length === 1 ? '' : 'es'} · {qty(fifoQty, it.unit)}
                          </button>
                          {list[0] && (
                            <div
                              className="meta"
                              style={{ maxWidth: 165, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                              title={`Oldest: ${fmtDate(list[0].receivedDate)} · ${list[0].supplier}`}
                            >
                              {fmtDate(list[0].receivedDate)} · {list[0].supplier}
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="meta">—</span>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>Nu. {money(oldestRate)}</td>
                    <td style={{ fontWeight: 700, color: 'var(--color-primary-green)', whiteSpace: 'nowrap' }}>Nu. {money(fifoVal)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '3px 7px', fontSize: 11 }}
                        onClick={() => {
                          setErr('');
                          setOkMsg('');
                          setIsNewItemIn(false);
                          setStockInType('new');
                          setToolId(it.id);
                          setStockInSearch(`${it.name}${it.code ? ` (${it.code})` : ''}`);
                          setStockInListOpen(false);
                          setUnitIn(it.unit || '');
                          setInOrgNodeId(it.orgNodeId || '');
                          setBaseRate(String(it.rate ?? ''));
                          setMinStockIn(String(it.minStock ?? ''));
                          const itemBatches = batchesByTool.get(it.id) || [];
                          setCreateNewBatch(true);
                          setTargetBatchId(itemBatches[itemBatches.length - 1]?.id || '');
                          setQtyIn('');
                          setModalMode('stock_in');
                        }}
                      >
                        + In
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '3px 7px', fontSize: 11 }}
                        onClick={() => {
                          setErr('');
                          setOkMsg('');
                          setOutCart([]);
                          setIssueQty('');
                          setSelectedBatchIds([]);
                          setIssueToolId(it.id);
                          setIssueSearch(`${it.name}${it.code ? ` (${it.code})` : ''} [${it.orgNode?.name || 'Shared'}]`);
                          setIssueListOpen(false);
                          setOutBatchMode('auto');
                          setManualBatchQty({});
                          setOutStoreFilter('ALL');
                          setModalMode('stock_out');
                        }}
                      >
                        - Out
                      </button>
                      {canEditItems && (
                        <>
                        <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '3px 7px', fontSize: 11 }}
                        onClick={() => {
                          setErr('');
                          setOkMsg('');
                          setEditItemId(it.id);
                          setItemName(it.name);
                          setItemCode(it.code || '');
                          setItemUnit(it.unit || '');
                          setItemSpec(it.specification || '');
                          setItemRate(String(it.rate ?? ''));
                          setItemQty(String(it.quantity ?? ''));
                          setItemMinStock(String(it.minStock ?? ''));
                          setItemOrgNodeId(it.orgNodeId || '');
                          setModalMode('edit_item');
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Delete item"
                        disabled={busy}
                          onClick={() => void remove({ action: 'DELETE_ITEM', id: it.id }, `Remove "${it.name}" from the store list? Its past issues are kept.`)}
                      >
                        ×
                      </button>
                        </>
                      )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {ledgerTab === 'items' && itemsViewMode === 'card' && (
        <div style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12, padding: '8px 10px', borderRadius: 8, background: '#f8fafc', border: '1px solid var(--border)' }}>
            <select
              value={colStoreFilter}
              onChange={(e) => setColStoreFilter(e.target.value)}
              style={{ padding: '5px 8px', fontSize: 12.5, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff' }}
            >
              <option value="ALL">Store (All)</option>
              <option value="Shared">Shared</option>
              {storeFilterOptions.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <select
              value={colStatusFilter}
              onChange={(e) => setColStatusFilter(e.target.value as 'ALL' | 'IN_STOCK' | 'ALMOST_LOW' | 'LOW' | 'OUT')}
              style={{ padding: '5px 8px', fontSize: 12.5, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff' }}
            >
              <option value="ALL">Status (All)</option>
              <option value="IN_STOCK">In Stock</option>
              <option value="ALMOST_LOW">Reorder Soon</option>
              <option value="LOW">Low Stock</option>
              <option value="OUT">Out of Stock</option>
            </select>
            <select
              value={colSort}
              onChange={(e) => setColSort(e.target.value as typeof colSort)}
              style={{ padding: '5px 8px', fontSize: 12.5, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff' }}
            >
              <option value="DEFAULT">Sort: Recent Stock-In First</option>
              <option value="ITEM_ASC">Item Name (A–Z)</option>
              <option value="AVAIL_DESC">Stock (High–Low)</option>
              <option value="AVAIL_ASC">Stock (Low–High)</option>
              <option value="BATCH_DESC">Most Batches</option>
              <option value="RATE_DESC">Rate (High–Low)</option>
              <option value="VAL_DESC">Value (High–Low)</option>
            </select>
            {hasColFilters && (
              <button type="button" className="btn btn-secondary" onClick={resetColFilters} style={{ padding: '4px 10px', fontSize: 12 }}>
                Reset Filters
              </button>
            )}
            <span className="meta" style={{ marginLeft: 'auto' }}>Showing {filteredItems.length} item(s)</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(295px, 1fr))', gap: 12 }}>
            {filteredItems.map((it) => {
              const list = batchesByTool.get(it.id) || [];
              const fifoQty = list.reduce((s, b) => s + b.qtyRemaining, 0);
              const fifoVal = list.reduce((s, b) => s + b.qtyRemaining * b.landedUnitRate, 0);
              const oldestRate = list[0]?.landedUnitRate ?? it.rate ?? 0;
              const avail = availableOf(it) ?? 0;
              const cardBg = STATUS[statusOf(it)].row;
              const cardBorder = STATUS[statusOf(it)].border;
              const badgeStyle = STATUS[statusOf(it)].badge;
              const statusLabel = STATUS[statusOf(it)].label;
              const usedQty = list.filter((b) => b.isUsedReturn && b.qtyRemaining > 0).reduce((s, b) => s + b.qtyRemaining, 0);
              return (
                <div
                  key={it.id}
                  style={{
                    background: cardBg,
                    border: `1px solid ${cardBorder}`,
                    borderRadius: 10,
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a', lineHeight: 1.3 }}>
                        {it.name}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 4, fontSize: 11.5, color: '#475569' }}>
                        {it.code && <span style={{ padding: '1px 6px', borderRadius: 4, background: 'rgba(255,255,255,0.8)', border: '1px solid rgba(0,0,0,0.08)', fontWeight: 600 }}>{it.code}</span>}
                        <span><b>{it.orgNode?.name || 'Shared'}</b></span>
                        <span>· Min: <b>{it.minStock != null ? it.minStock : '—'}</b></span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
                      <span className="tag" style={{ ...badgeStyle, fontWeight: 700, whiteSpace: 'nowrap' }}>{statusLabel}</span>
                      {usedQty > 0 && (
                        <span style={{ padding: '1px 6px', borderRadius: 999, background: '#fef3c7', color: '#92400e', fontSize: 10.5, fontWeight: 700, whiteSpace: 'nowrap' }}>
                          USED ({qty(usedQty, it.unit)})
                        </span>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', background: '#fff', padding: '8px 4px', borderRadius: 8, border: '1px solid rgba(0,0,0,0.07)' }}>
                    <div style={{ padding: '0 8px', borderRight: '1px solid #e2e8f0' }}>
                      <div className="meta" style={{ fontSize: 11 }}>Stock Avail.</div>
                      <div style={{ fontWeight: 700, fontSize: 13, marginTop: 2 }}>{qty(avail, it.unit)}</div>
                    </div>
                    <div style={{ padding: '0 8px', borderRight: '1px solid #e2e8f0' }}>
                      <div className="meta" style={{ fontSize: 11 }}>Unit Rate</div>
                      <div style={{ fontWeight: 700, fontSize: 13, marginTop: 2 }}>Nu. {money(oldestRate)}</div>
                    </div>
                    <div style={{ padding: '0 8px' }}>
                      <div className="meta" style={{ fontSize: 11 }}>Total Value</div>
                      <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--color-primary-green)', marginTop: 2 }}>Nu. {money(fifoVal)}</div>
                    </div>
                  </div>

                  {list.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setDetailItemId(it.id);
                        setModalMode('item_details');
                      }}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        width: '100%',
                        padding: '7px 10px',
                        borderRadius: 7,
                        border: '1px solid rgba(0,0,0,0.08)',
                        background: '#fff',
                        cursor: 'pointer',
                        fontSize: 12,
                        textAlign: 'left',
                      }}
                    >
                      <span style={{ color: 'var(--color-primary-green)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {list.length} Batch{list.length === 1 ? '' : 'es'} · {qty(fifoQty, it.unit)}
                      </span>
                      <span className="meta" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {list[0] ? `${fmtDate(list[0].receivedDate)} · ${list[0].supplier}` : 'View details →'}
                      </span>
                    </button>
                  )}

                  <div style={{ display: 'flex', gap: 6, marginTop: 'auto', paddingTop: 4, borderTop: '1px solid rgba(0,0,0,0.06)' }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ flex: 1, padding: '4px 8px', fontSize: 11.5 }}
                      onClick={() => {
                        setErr('');
                        setOkMsg('');
                        setIsNewItemIn(false);
                        setStockInType('new');
                        setToolId(it.id);
                        setStockInSearch(`${it.name}${it.code ? ` (${it.code})` : ''}`);
                        setStockInListOpen(false);
                        setUnitIn(it.unit || '');
                        setInOrgNodeId(it.orgNodeId || '');
                        setBaseRate(String(it.rate ?? ''));
                        setMinStockIn(String(it.minStock ?? ''));
                        const itemBatches = batchesByTool.get(it.id) || [];
                        setCreateNewBatch(true);
                        setTargetBatchId(itemBatches[itemBatches.length - 1]?.id || '');
                        setQtyIn('');
                        setModalMode('stock_in');
                      }}
                    >
                      + In
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ flex: 1, padding: '4px 8px', fontSize: 11.5 }}
                      onClick={() => {
                        setErr('');
                        setOkMsg('');
                        setOutCart([]);
                        setIssueQty('');
                        setSelectedBatchIds([]);
                        setIssueToolId(it.id);
                        setIssueSearch(`${it.name}${it.code ? ` (${it.code})` : ''} [${it.orgNode?.name || 'Shared'}]`);
                        setIssueListOpen(false);
                        setOutBatchMode('auto');
                        setSelectedBatchIds([]);
                        setManualBatchQty({});
                        setOutStoreFilter('ALL');
                        setModalMode('stock_out');
                      }}
                    >
                      - Out
                    </button>
                    {canEditItems && (
                        <>
                        <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '4px 8px', fontSize: 11.5 }}
                      onClick={() => {
                        setErr('');
                        setOkMsg('');
                        setEditItemId(it.id);
                        setItemName(it.name);
                        setItemCode(it.code || '');
                        setItemUnit(it.unit || '');
                        setItemSpec(it.specification || '');
                        setItemRate(String(it.rate ?? ''));
                        setItemQty(String(it.quantity ?? ''));
                        setItemMinStock(String(it.minStock ?? ''));
                        setItemOrgNodeId(it.orgNodeId || '');
                        setModalMode('edit_item');
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Delete item"
                      disabled={busy}
                          onClick={() => void remove({ action: 'DELETE_ITEM', id: it.id }, `Remove "${it.name}" from the store list? Its past issues are kept.`)}
                    >
                      ×
                    </button>
                        </>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {ledgerTab === 'requisitions' && (
        <div style={{ marginTop: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {([
                { k: 'REQUESTED', label: 'Awaiting Issue' },
                { k: 'ISSUED', label: 'Awaiting Return' },
                { k: 'RETURNED', label: 'Returned' },
                { k: 'ALL', label: 'All' },
              ] as const).map((f) => (
                <button
                  key={f.k}
                  type="button"
                  className={reqFilter === f.k ? 'btn btn-primary' : 'btn btn-secondary'}
                  style={{ padding: '4px 9px', fontSize: 11.5 }}
                  onClick={() => setReqFilter(f.k)}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {reqFilter === 'REQUESTED' && pendingRequisitions.length > 0 && (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <select
                  value={reqSiteFilter}
                  onChange={(e) => setReqSiteFilter(e.target.value)}
                  style={{ maxWidth: 200, padding: '4px 8px', fontSize: 12 }}
                >
                  <option value="">All Sites</option>
                  {Array.from(new Set(pendingRequisitions.map((r) => r.group.siteLocation || r.group.orgNode.name))).map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                {reqSiteFilter && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    style={{ padding: '4px 10px', fontSize: 11.5 }}
                    onClick={() => void issueAllForSite(reqSiteFilter, filteredRequisitions)}
                  >
                    Issue All ({filteredRequisitions.length})
                  </button>
                )}
              </div>
            )}
          </div>
          <div style={{ overflowX: 'auto' }}>
          <table className="plan-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Site &amp; Department</th>
                <th>Item</th>
                <th>Status</th>
                <th>Requested / Issued</th>
                <th>Stock Avail.</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredRequisitions.map((r) => {
                const it = activeItems.find((x) => x.id === r.tool.id);
                const avail = availableFor(r, it);
                const st = requisitionStatus(r);
                return (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.group.workDistribution.distributionDate)}</td>
                    <td>
                      <b>{r.group.siteLocation || 'No site'}</b>
                      <div className="meta">{r.group.orgNode.name}</div>
                    </td>
                    <td>
                      <b>{r.tool.name}</b>
                      {r.tool.code && <span className="meta"> · {r.tool.code}</span>}
                    </td>
                    <td>
                      <span className={`tag ${st === 'ISSUED' ? 'tag-published' : 'tag-draft'}`}>{st}</span>
                    </td>
                    <td style={{ fontWeight: 700 }}>
                      {qty(r.quantityRequested, r.tool.unit)}
                      {r.quantityIssued ? <div className="meta">Issued: {r.quantityIssued}</div> : null}
                    </td>
                    <td>{qty(avail, r.tool.unit)}</td>
                    <td>
                      {st === 'REQUESTED' && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={busy}
                          style={{ padding: '4px 10px', fontSize: 11.5 }}
                          onClick={() => openRequisitionConfirm(r)}
                        >
                          Issue Now
                        </button>
                      )}
                      {st === 'ISSUED' && (
                        <ReturnCell row={r} busy={busy} onReturn={(n) => void recordReturn(r, n)} />
                      )}
                      {st === 'RETURNED' && <span className="meta">Returned</span>}
                    </td>
                  </tr>
                );
              })}
              {filteredRequisitions.length === 0 && (
                <tr><td colSpan={7} className="meta">No requisitions match this filter.</td></tr>
              )}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {ledgerTab === 'batches' && (
        <div style={{ overflowX: 'auto', marginTop: 10 }}>
          <table className="plan-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Item</th>
                <th>Store</th>
                <th>Supplier / Inv</th>
                <th>Qty (Rem / Rec)</th>
                <th>Base Rate</th>
                <th>GST</th>
                <th>Transport</th>
                <th>Loading</th>
                <th>Unloading</th>
                <th>Landed Rate</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredBatches.map((b) => {
                const bItem = activeItems.find((x) => x.id === b.toolId);
                return (
                <tr key={b.id}>
                  <td>{fmtDate(b.receivedDate)}</td>
                  <td>
                    <b>{b.itemName}</b>
                    {b.isUsedReturn && (
                      <span style={{ marginLeft: 6, padding: '1px 6px', borderRadius: 999, background: '#fef3c7', color: '#92400e', fontSize: 10.5, fontWeight: 700 }}>
                        USED · {b.condition || 'Used'} (-{b.depreciationPct ?? 0}%)
                      </span>
                    )}
                  </td>
                  <td>{bItem?.orgNode?.name || 'Shared'}</td>
                  <td>
                    {b.supplier}
                    {b.invoiceNo && <div className="meta">Inv: {b.invoiceNo}</div>}
                  </td>
                  <td>{b.qtyRemaining} / {b.qtyReceived} {b.unit || ''}</td>
                  <td>Nu. {money(b.baseRate)}</td>
                  <td>{b.bstPct}% (Nu. {money(b.bstAmount)})</td>
                  <td>Nu. {money(b.transportCharge)}</td>
                  <td>Nu. {money(b.loadingCharge)}</td>
                  <td>Nu. {money(b.unloadingCharge)}</td>
                  <td style={{ fontWeight: 700, color: 'var(--color-primary-green)' }}>Nu. {money(b.landedUnitRate)}</td>
                  <td style={{ whiteSpace: 'nowrap', display: 'flex', gap: 4 }}>
                    {b.receiptLineId ? (
                        <span className="meta" title="Change it in Bills / Received">From bill</span>
                      ) : (
                        <>
                        <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '3px 7px', fontSize: 11 }}
                      onClick={() => {
                        setErr('');
                        setOkMsg('');
                        setIsNewItemIn(false);
                        setEditBatchId(b.id);
                        setToolId(b.toolId);
                        setStockInSearch(`${b.itemName}${b.itemCode ? ` (${b.itemCode})` : ''}`);
                        setUnitIn(b.unit || '');
                        setReceivedDate(b.receivedDate);
                        setSupplier(b.supplier);
                        setInvoiceNo(b.invoiceNo || '');
                        setQtyIn(String(b.qtyReceived));
                        setBaseRate(String(b.baseRate));
                        setBstPct(String(b.bstPct));
                        setTransportCharge(String(b.transportCharge));
                        setLoadingCharge(String(b.loadingCharge));
                        setUnloadingCharge(String(b.unloadingCharge));
                        setModalMode('edit_batch');
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Delete batch"
                      disabled={busy}
                          onClick={() => void remove({ action: 'DELETE_BATCH', batchId: b.id }, `Delete this batch of ${b.itemName}? The ${qty(b.qtyRemaining, b.unit)} left in it comes off the stock.`)}
                    >
                      ×
                    </button>
                        </>
                      )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {ledgerTab === 'history' && (
        <div style={{ marginTop: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className={historyView === 'issued' ? 'btn btn-primary' : 'btn btn-secondary'}
                style={{ padding: '4px 10px', fontSize: 11.5 }}
                onClick={() => setHistoryView('issued')}
              >
                Issued Register ({monthIssues.length})
              </button>
              <button
                type="button"
                className={historyView === 'audit' ? 'btn btn-primary' : 'btn btn-secondary'}
                style={{ padding: '4px 10px', fontSize: 11.5 }}
                onClick={() => setHistoryView('audit')}
              >
                Activity &amp; Audit Log ({filteredAuditLogs.length})
              </button>
            </div>
          </div>
          {historyView === 'issued' ? (
            <>
              {issuedSiteTotals.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                  {issuedSiteTotals.map(([site, tot]) => (
                    <button
                      key={site}
                      type="button"
                      className="tag tag-published"
                      onClick={() => {
                        setDetailSiteName(site);
                        setModalMode('site_details');
                      }}
                      style={{ fontSize: 11.5, cursor: 'pointer', border: '1px solid #a7f3d0' }}
                      title={`Click to view detailed breakdown for ${site}`}
                    >
                      {site}: Nu. {money(tot)}
                    </button>
                  ))}
                </div>
              )}
              <div style={{ overflowX: 'auto' }}>
                <table className="plan-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Item</th>
                      <th>Site</th>
                      <th>Person</th>
                      <th>Purpose</th>
                      <th>Qty</th>
                      <th>Avg Rate</th>
                      <th>Total Cost</th>
                      <th>Return &amp; Depreciation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthIssues.map((iss) => {
                      const retQtySoFar = Number(iss.returnedQty || 0);
                      const maxRet = Math.max(0, Math.round((iss.totalQty - retQtySoFar) * 1000) / 1000);
                      const totDep = (iss.returns || []).reduce((s, r) => s + r.depreciationAmount, 0);
                      const totRetVal = (iss.returns || []).reduce((s, r) => s + r.returnValue, 0);
                      return (
                        <tr key={iss.id}>
                          <td>{fmtDate(iss.issueDate)}</td>
                          <td><b>{iss.itemName}</b></td>
                          <td>{iss.issuedSite || iss.issuedTo}</td>
                          <td>{iss.issuedPerson || '—'}</td>
                          <td>{iss.purpose || '—'}</td>
                          <td>{qty(iss.totalQty, iss.unit)}</td>
                          <td>Nu. {money(iss.avgFifoRate)}</td>
                          <td style={{ fontWeight: 700 }}>
                            Nu. {money(iss.totalFifoCost)}
                            {totRetVal > 0 && (
                              <div className="meta">Net Site: Nu. {money(Math.max(0, iss.totalFifoCost - totRetVal))}</div>
                            )}
                          </td>
                          <td>
                            {retQtySoFar > 0 && (
                              <div style={{ fontSize: 11.5, marginBottom: maxRet > 0 ? 4 : 0 }}>
                                Returned: <b>{qty(retQtySoFar, iss.unit)}</b>
                                <div className="meta">Dep Cost: Nu. {money(totDep)} · Stock Back: Nu. {money(totRetVal)}</div>
                              </div>
                            )}
                            {iss.transfer ? (
                          <span className="tag">Store transfer</span>
                        ) : maxRet > 0 ? (
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ padding: '3px 8px', fontSize: 11 }}
                                onClick={() => {
                                  setErr('');
                                  setOkMsg('');
                                  setActiveReturnIssue(iss);
                                  setRetQty(String(maxRet));
                                  setRetDate(today());
                                  const issItem = activeItems.find((x) => x.id === iss.toolId);
                                  setRetStoreId(issItem?.orgNodeId || '');
                                  setRetItemPrice(String(iss.avgFifoRate || 0));
                                  setRetCondition('Used');
                                  setRetDepPct('20');
                                  setRetRemarks('');
                                  setModalMode('return_used');
                                }}
                              >
                                ↩ Return from Site
                              </button>
                            ) : (
                              <span className="tag tag-published">Fully Returned</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {monthIssues.length === 0 && (
                      <tr><td colSpan={9} className="meta">No stock issues recorded for this period.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="plan-table">
                <thead>
                  <tr>
                    <th>Date &amp; Time</th>
                    <th>Action</th>
                    <th>Item</th>
                    <th>Done By</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAuditLogs.map((a) => (
                    <tr key={a.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime12h(a.timestamp)}</td>
                      <td><span className="tag tag-published">{a.action}</span></td>
                      <td><b>{a.itemName}</b></td>
                      <td>{a.performedBy}</td>
                      <td>{a.details}</td>
                    </tr>
                  ))}
                  {filteredAuditLogs.length === 0 && (
                    <tr><td colSpan={5} className="meta">No activity history recorded yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Item Batch & Store Details Modal */}
      {modalMode === 'item_details' && detailItemId && (() => {
        const dItem = activeItems.find((x) => x.id === detailItemId);
        if (!dItem) return null;
        const allItemBatches = batches.filter((b) => b.toolId === dItem.id);
        const totalAvail = availableOf(dItem) ?? 0;
        const totalRemVal = allItemBatches.reduce((s, b) => s + b.qtyRemaining * b.landedUnitRate, 0);
        return (
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
            onClick={(e) => { if (e.target === e.currentTarget) setModalMode('none'); }}
          >
            <div className="card" style={{ width: '100%', maxWidth: 880, maxHeight: '90vh', overflowY: 'auto', margin: 0, boxShadow: '0 20px 50px rgba(0,0,0,0.3)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
                <div>
                  <h3 style={{ margin: 0 }}>
                    {dItem.name} {dItem.code && <span className="meta">({dItem.code})</span>}
                  </h3>
                  <div className="meta">
                    Store: <b>{dItem.orgNode?.name || 'Shared'}</b> · Available: <b>{qty(totalAvail, dItem.unit)}</b> · Total Value: <b style={{ color: 'var(--color-primary-green)' }}>Nu. {money(totalRemVal)}</b>
                  </div>
                </div>
                <button type="button" className="icon-btn" onClick={() => setModalMode('none')} title="Close">×</button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {allItemBatches.map((b) => (
                  <div
                    key={b.id}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 10,
                      padding: '10px 12px',
                      background: b.qtyRemaining > 0 ? '#f8fafc' : '#fef2f2',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <b>{fmtDate(b.receivedDate)}</b>
                          <span>·</span>
                          <b>{b.supplier}</b>
                          {b.invoiceNo && <span className="meta">({b.invoiceNo})</span>}
                          {b.isUsedReturn && (
                            <span style={{ padding: '1px 6px', borderRadius: 999, background: '#fef3c7', color: '#92400e', fontSize: 10.5, fontWeight: 700 }}>
                              USED · {b.condition || 'Used'} (-{b.depreciationPct ?? 0}%)
                            </span>
                          )}
                        </div>
                        <div className="meta" style={{ marginTop: 4 }}>
                          Base: <b>Nu. {money(b.baseRate)}</b> · GST: <b>{b.bstPct}% (Nu. {money(b.bstAmount)})</b> · Transport: <b>Nu. {money(b.transportCharge)}</b> · Load/Unload: <b>Nu. {money(b.loadingCharge + b.unloadingCharge)}</b>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: 12 }}>
                            Qty: <b style={{ color: b.qtyRemaining > 0 ? 'var(--color-primary-green)' : '#b91c1c' }}>{qty(b.qtyRemaining, b.unit || dItem.unit)}</b>
                            <span className="meta"> / {qty(b.qtyReceived, b.unit || dItem.unit)}</span>
                          </div>
                          <div style={{ fontSize: 12.5, marginTop: 2 }}>
                            Unit Rate: <b>Nu. {money(b.landedUnitRate)}</b> · Value: <b style={{ color: 'var(--color-primary-green)' }}>Nu. {money(b.qtyRemaining * b.landedUnitRate)}</b>
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {b.receiptLineId ? (
                        <span className="meta" title="Change it in Bills / Received">From bill</span>
                      ) : (
                        <>
                        <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '4px 9px', fontSize: 11.5 }}
                            onClick={() => {
                              setErr('');
                              setOkMsg('');
                              setIsNewItemIn(false);
                              setEditBatchId(b.id);
                              setToolId(b.toolId);
                              setStockInSearch(`${b.itemName}${b.itemCode ? ` (${b.itemCode})` : ''}`);
                              setUnitIn(b.unit || dItem.unit || '');
                              setReceivedDate(b.receivedDate);
                              setSupplier(b.supplier);
                              setInvoiceNo(b.invoiceNo || '');
                              setQtyIn(String(b.qtyReceived));
                              setBaseRate(String(b.baseRate));
                              setBstPct(String(b.bstPct));
                              setTransportCharge(String(b.transportCharge));
                              setLoadingCharge(String(b.loadingCharge));
                              setUnloadingCharge(String(b.unloadingCharge));
                              setModalMode('edit_batch');
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            title="Delete batch"
                            disabled={busy}
                          onClick={() => void remove({ action: 'DELETE_BATCH', batchId: b.id }, `Delete this batch of ${b.itemName}? The ${qty(b.qtyRemaining, b.unit)} left in it comes off the stock.`)}
                          >
                            ×
                          </button>
                        </>
                      )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
                {allItemBatches.length === 0 && (
                  <div className="meta" style={{ padding: 10 }}>No batches recorded for this item in {dItem.orgNode?.name || 'Shared'}.</div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setToolId(dItem.id);
                    setStockInSearch(`${dItem.name}${dItem.code ? ` (${dItem.code})` : ''}`);
                    setStockInListOpen(false);
                    setUnitIn(dItem.unit || '');
                    setInOrgNodeId(dItem.orgNodeId || '');
                    setBaseRate(String(dItem.rate ?? ''));
                    setMinStockIn(String(dItem.minStock ?? ''));
                    setCreateNewBatch(true);
                    setTargetBatchId(allItemBatches[allItemBatches.length - 1]?.id || '');
                    setQtyIn('');
                    setModalMode('stock_in');
                  }}
                >
                  + Stock In
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setIssueToolId(dItem.id);
                    setIssueSearch(`${dItem.name}${dItem.code ? ` (${dItem.code})` : ''} [${dItem.orgNode?.name || 'Shared'}]`);
                    setIssueListOpen(false);
                    setOutBatchMode('auto');
                    setManualBatchQty({});
                    setOutStoreFilter('ALL');
                    setModalMode('stock_out');
                  }}
                >
                  - Stock Out
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setModalMode('none')}>Close</button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Return Used Item from Site + Depreciation Modal */}
      {modalMode === 'return_used' && activeReturnIssue && (() => {
        const alreadyRet = Number(activeReturnIssue.returnedQty || 0);
        const maxRet = Math.max(0, Math.round((activeReturnIssue.totalQty - alreadyRet) * 1000) / 1000);
        const rQty = Math.max(0, Number(retQty || 0));
        const origRate = Math.max(0, Number(retItemPrice || activeReturnIssue.avgFifoRate || 0));
        const depPctNum = Math.min(100, Math.max(0, Number(retDepPct || 0)));
        const depPerUnit = Math.round(origRate * (depPctNum / 100) * 100) / 100;
        const newRate = Math.max(0, Math.round((origRate - depPerUnit) * 100) / 100);
        const depTotal = Math.round(rQty * depPerUnit * 100) / 100;
        const returnValTotal = Math.round(rQty * newRate * 100) / 100;
        return (
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
            onClick={(e) => { if (e.target === e.currentTarget) setModalMode('none'); }}
          >
            <div className="card" style={{ width: '100%', maxWidth: 640, maxHeight: '90vh', overflowY: 'auto', margin: 0, boxShadow: '0 20px 50px rgba(0,0,0,0.3)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
                <div>
                  <h3 style={{ margin: 0 }}>↩ Return Used Item &amp; Depreciation</h3>
                  <div className="meta">
                    <b>{activeReturnIssue.itemName}</b> · From: <b>{activeReturnIssue.issuedSite || activeReturnIssue.issuedTo}</b>
                  </div>
                </div>
                <button type="button" className="icon-btn" onClick={() => setModalMode('none')} title="Close">×</button>
              </div>
              <form onSubmit={submitReturnUsed} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
                {err && <div style={{ gridColumn: '1 / -1' }}><ErrorCard msg={err} /></div>}
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Return to Store *</label>
                  <select value={retStoreId} onChange={(e) => setRetStoreId(e.target.value)}>
                    <option value="">Shared (All Stores)</option>
                    {storeUnits.map((su) => (
                      <option key={su.id} value={su.id}>{su.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Return Date *</label>
                  <DateField value={retDate} onChange={(v) => v && setRetDate(v)} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Return Qty * (Max: {maxRet} {activeReturnIssue.unit || ''})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={maxRet}
                    required
                    value={retQty}
                    onChange={(e) => setRetQty(e.target.value)}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Item Price (Nu. / {activeReturnIssue.unit || 'unit'})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={retItemPrice}
                    onChange={(e) => setRetItemPrice(e.target.value)}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Item Condition *</label>
                  <select
                    value={retCondition}
                    onChange={(e) => setRetCondition(e.target.value as 'Good' | 'Used' | 'Damaged')}
                  >
                    <option value="Good">Good (Reusable)</option>
                    <option value="Used">Used (Fair Wear)</option>
                    <option value="Damaged">Damaged / Heavy Wear</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Depreciation (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    placeholder="e.g. 20"
                    value={retDepPct}
                    onChange={(e) => setRetDepPct(e.target.value)}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0, gridColumn: '1 / -1' }}>
                  <label>Remarks / Notes</label>
                  <input placeholder="e.g. Returned after shuttering work at Block A" value={retRemarks} onChange={(e) => setRetRemarks(e.target.value)} />
                </div>

                <div style={{ gridColumn: '1 / -1', padding: '10px 12px', borderRadius: 8, background: '#f8fafc', border: '1px solid var(--border)', fontSize: 12.5, display: 'grid', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Original Value ({rQty} × Nu. {money(origRate)}):</span>
                    <b>Nu. {money(rQty * origRate)}</b>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#b45309' }}>
                    <span>Depreciation Cost ({depPctNum}% — Charged to {activeReturnIssue.issuedSite || activeReturnIssue.issuedTo}):</span>
                    <b>- Nu. {money(depTotal)} (Nu. {money(depPerUnit)} / {activeReturnIssue.unit || 'unit'})</b>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-primary-green)', fontWeight: 700, paddingTop: 4, borderTop: '1px solid var(--border)' }}>
                    <span>Return Stock Value (New Re-Issue Rate for Next Site):</span>
                    <span>Nu. {money(returnValTotal)} (Nu. {money(newRate)} / {activeReturnIssue.unit || 'unit'})</span>
                  </div>
                </div>

                <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setModalMode('none')}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={busy || rQty <= 0 || rQty > maxRet}>
                    {busy ? 'Saving…' : 'Confirm Return to Store'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Site Issued Detailed Breakdown Modal */}
      {modalMode === 'site_details' && detailSiteName && (() => {
        const siteIssues = monthIssues.filter((iss) => !iss.transfer && (iss.issuedSite || iss.issuedTo || 'Site') === detailSiteName);
        const grossCost = siteIssues.reduce((s, i) => s + i.totalFifoCost, 0);
        const totRetVal = siteIssues.reduce((s, i) => s + (i.returns || []).reduce((rs, r) => rs + r.returnValue, 0), 0);
        const totDep = siteIssues.reduce((s, i) => s + (i.returns || []).reduce((rs, r) => rs + r.depreciationAmount, 0), 0);
        const netCost = Math.max(0, Math.round((grossCost - totRetVal) * 100) / 100);
        return (
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
            onClick={(e) => { if (e.target === e.currentTarget) setModalMode('none'); }}
          >
            <div className="card" style={{ width: '100%', maxWidth: 860, maxHeight: '90vh', overflowY: 'auto', margin: 0, boxShadow: '0 20px 50px rgba(0,0,0,0.3)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
                <div>
                  <h3 style={{ margin: 0 }}>{detailSiteName} — Issued Detailed Breakdown</h3>
                  <div className="meta">
                    {siteIssues.length} issue{siteIssues.length === 1 ? '' : 's'}
                    {(fromDate || toDate) && ` · Period: ${fromDate || 'Start'} to ${toDate || 'Today'}`}
                  </div>
                </div>
                <button type="button" className="icon-btn" onClick={() => setModalMode('none')} title="Close">×</button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, marginBottom: 12 }}>
                <div style={{ padding: '8px 10px', borderRadius: 8, background: '#f8fafc', border: '1px solid var(--border)' }}>
                  <div className="meta" style={{ fontSize: 11 }}>Gross Issued Cost</div>
                  <div style={{ fontSize: 15, fontWeight: 800 }}>Nu. {money(grossCost)}</div>
                </div>
                <div style={{ padding: '8px 10px', borderRadius: 8, background: '#f8fafc', border: '1px solid var(--border)' }}>
                  <div className="meta" style={{ fontSize: 11 }}>Returned Stock Value</div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--color-primary-green)' }}>Nu. {money(totRetVal)}</div>
                </div>
                <div style={{ padding: '8px 10px', borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a' }}>
                  <div className="meta" style={{ fontSize: 11 }}>Depreciation Charged</div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: '#b45309' }}>Nu. {money(totDep)}</div>
                </div>
                <div style={{ padding: '8px 10px', borderRadius: 8, background: 'var(--green-50)', border: '1px solid #a7f3d0' }}>
                  <div className="meta" style={{ fontSize: 11, color: '#065f46' }}>Net Site Cost</div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--color-primary-green)' }}>Nu. {money(netCost)}</div>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {siteIssues.map((iss) => {
                  const itObj = activeItems.find((x) => x.id === iss.toolId);
                  const retQtySoFar = Number(iss.returnedQty || 0);
                  const maxRet = Math.max(0, Math.round((iss.totalQty - retQtySoFar) * 1000) / 1000);
                  const issRetVal = (iss.returns || []).reduce((s, r) => s + r.returnValue, 0);
                  const issDep = (iss.returns || []).reduce((s, r) => s + r.depreciationAmount, 0);
                  const issNet = Math.max(0, Math.round((iss.totalFifoCost - issRetVal) * 100) / 100);
                  return (
                    <div key={iss.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '12px 14px', background: '#f8fafc', display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 700, fontSize: 15, color: '#0f172a' }}>{iss.itemName}</span>
                          <span style={{ padding: '2px 8px', borderRadius: 999, background: '#e2e8f0', color: '#334155', fontSize: 11.5, fontWeight: 600 }}>
                            {itObj?.orgNode?.name || 'Shared'}
                          </span>
                          {retQtySoFar >= iss.totalQty ? (
                            <span style={{ padding: '2px 8px', borderRadius: 999, background: '#dcfce7', color: '#15803d', fontSize: 11, fontWeight: 700 }}>
                              Fully Returned
                            </span>
                          ) : retQtySoFar > 0 ? (
                            <span style={{ padding: '2px 8px', borderRadius: 999, background: '#fef3c7', color: '#92400e', fontSize: 11, fontWeight: 700 }}>
                              Partially Returned
                            </span>
                          ) : null}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <div style={{ textAlign: 'right' }}>
                            <span className="meta" style={{ fontSize: 11.5 }}>Gross Cost: </span>
                            <b style={{ fontSize: 14, color: '#0f172a' }}>Nu. {money(iss.totalFifoCost)}</b>
                            {issRetVal > 0 && (
                              <span style={{ marginLeft: 8, fontSize: 13.5, fontWeight: 800, color: 'var(--color-primary-green)' }}>
                                · Net: Nu. {money(issNet)}
                              </span>
                            )}
                          </div>
                          {maxRet > 0 && (
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ padding: '4px 10px', fontSize: 11.5 }}
                              onClick={() => {
                                setErr('');
                                setOkMsg('');
                                setActiveReturnIssue(iss);
                                setRetQty(String(maxRet));
                                setRetDate(today());
                                setRetStoreId(itObj?.orgNodeId || '');
                                setRetItemPrice(String(iss.avgFifoRate || 0));
                                setRetCondition('Used');
                                setRetDepPct('20');
                                setRetRemarks('');
                                setModalMode('return_used');
                              }}
                            >
                              ↩ Return from Site
                            </button>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, background: '#fff', padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(0,0,0,0.07)' }}>
                        <div>
                          <div className="meta" style={{ fontSize: 11 }}>Issue Date</div>
                          <div style={{ fontWeight: 600, fontSize: 12.5 }}>{fmtDate(iss.issueDate)}</div>
                        </div>
                        <div>
                          <div className="meta" style={{ fontSize: 11 }}>Qty &amp; Avg Rate</div>
                          <div style={{ fontWeight: 600, fontSize: 12.5 }}>{qty(iss.totalQty, iss.unit)} @ Nu. {money(iss.avgFifoRate)}</div>
                        </div>
                        <div>
                          <div className="meta" style={{ fontSize: 11 }}>Issued To Person</div>
                          <div style={{ fontWeight: 600, fontSize: 12.5 }}>{iss.issuedPerson || '—'}</div>
                        </div>
                        <div>
                          <div className="meta" style={{ fontSize: 11 }}>Purpose / Remarks</div>
                          <div style={{ fontWeight: 600, fontSize: 12.5 }}>{iss.purpose || '—'}</div>
                        </div>
                      </div>

                      {(iss.allocations || []).length > 0 && (
                        <div style={{ background: '#fff', padding: '7px 10px', borderRadius: 8, border: '1px solid rgba(0,0,0,0.07)', fontSize: 12 }}>
                          <span style={{ fontWeight: 700, color: '#334155', marginRight: 6 }}>Batch Source:</span>
                          {iss.allocations.map((a, idx) => {
                            return (
                              <span key={a.batchId + idx}>
                                {idx > 0 ? ' | ' : ''}
                                {fmtDate(a.receivedDate)} · <b>{a.supplier || 'Earlier stock'}</b>: {qty(a.qtyTaken, iss.unit)} @ Nu. {money(a.landedUnitRate)} = <b>Nu. {money(a.cost)}</b>
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {retQtySoFar > 0 && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, background: '#fffbeb', padding: '8px 10px', borderRadius: 8, border: '1px solid #fde68a', fontSize: 12.5 }}>
                          <div>
                            <div className="meta" style={{ fontSize: 11, color: '#92400e' }}>Returned Qty</div>
                            <div style={{ fontWeight: 700, color: '#92400e' }}>{qty(retQtySoFar, iss.unit)}</div>
                          </div>
                          <div>
                            <div className="meta" style={{ fontSize: 11, color: '#92400e' }}>Depreciation Charged</div>
                            <div style={{ fontWeight: 700, color: '#b45309' }}>Nu. {money(issDep)}</div>
                          </div>
                          <div>
                            <div className="meta" style={{ fontSize: 11, color: '#065f46' }}>Stock Returned Value</div>
                            <div style={{ fontWeight: 700, color: 'var(--color-primary-green)' }}>Nu. {money(issRetVal)}</div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {siteIssues.length === 0 && <div className="meta">No issued entries for {detailSiteName}.</div>}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setModalMode('none')}>Close</button>
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
}
