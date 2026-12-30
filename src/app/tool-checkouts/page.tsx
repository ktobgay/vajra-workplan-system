'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardList, PackagePlus, Boxes, MessageSquarePlus, ReceiptText, FileSpreadsheet, Layers, type LucideIcon } from 'lucide-react';
import { requisitionStatus } from '@/lib/toolRequisition';
import { stockLevel } from '@/lib/storeStock';
import { RequisitionsTab, type RequisitionRow } from '@/components/store/RequisitionsTab';
import { IssueTab } from '@/components/store/IssueTab';
import { StockTab } from '@/components/store/StockTab';
import { MaterialRequestsPanel } from '@/components/store/MaterialRequestsPanel';
import { ReceiptsTab } from '@/components/store/ReceiptsTab';
import { IssuedTab } from '@/components/store/IssuedTab';
import { StoreFifoTaxSection } from '@/components/store/StoreFifoTaxSection';
import { ErrorCard, type StoreItem } from '@/components/store/shared';
import { SAFETY_STORE_SITE } from '@/lib/safetyStoreTypes';
import { useSession } from 'next-auth/react';

type TabKey = 'requisitions' | 'issue' | 'stock' | 'requests' | 'bills' | 'issued' | 'fifo';

function findNodeByName(nodes: any[], name: string): any | null {
  for (const n of nodes) {
    if (n.name === name) return n;
    const found = findNodeByName(n.children || [], name);
    if (found) return found;
  }
  return null;
}

export default function StoreProcurementPage() {
  const { data: session } = useSession();
  // On VCSC-2 the Safety Store belongs to Construction & Safety Supervision.
  const withoutSafety = (session?.user as any)?.site === SAFETY_STORE_SITE;
  const [tab, setTabState] = useState<TabKey>('requisitions');
  const [rows, setRows] = useState<RequisitionRow[] | null>(null);
  const [items, setItems] = useState<StoreItem[]>([]);
  const [storeUnits, setStoreUnits] = useState<{ id: string; name: string }[]>([]);
  const [canEditItems, setCanEditItems] = useState(false);
  const [pendingRequests, setPendingRequests] = useState(0);
  const [isStore, setIsStore] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab') as TabKey | null;
    if (t) setTabState(t);
  }, []);
  const setTab = (t: TabKey) => {
    setTabState(t);
    window.history.replaceState(null, '', `?tab=${t}`);
  };

  const loadRequisitions = useCallback(async () => {
    const res = await fetch('/api/tool-checkouts');
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(d.error || 'Failed to load tool requisitions.');
      setRows([]);
      return;
    }
    setError('');
    setRows(d);
  }, []);
  const loadItems = useCallback(async () => {
    const d = await fetch('/api/tools-equipment', { cache: 'no-store' }).then((r) => r.json());
    setItems(Array.isArray(d) ? d : []);
  }, []);
  const loadAlerts = useCallback(async () => {
    const d = await fetch('/api/store/alerts').then((r) => (r.ok ? r.json() : null));
    setIsStore(!!d); // alerts are store-head only, so a 403 means "not the store head"
    if (d) setPendingRequests(d.pendingMaterialRequests ?? 0);
  }, []);
  const reloadAll = useCallback(async () => {
    await Promise.all([loadRequisitions(), loadItems(), loadAlerts()]);
  }, [loadRequisitions, loadItems, loadAlerts]);

  useEffect(() => {
    reloadAll();
    fetch('/api/org/am-i-store-procurement-head')
      .then((r) => r.json())
      .then((d) => setCanEditItems(!!d.allowed));
    fetch('/api/org')
      .then((r) => r.json())
      .then((tree) => {
        const section = findNodeByName(Array.isArray(tree) ? tree : [], 'Store & Procurement Section');
        setStoreUnits(
          ((section?.children || []) as any[])
            .slice()
            .sort((a, b) => a.order - b.order)
            .map((n) => ({ id: n.id, name: n.name }))
        );
      });
  }, [reloadAll]);

  const ownStores = useMemo(() => storeUnits.filter((u) => !withoutSafety || u.name !== 'Safety Store'), [storeUnits, withoutSafety]);
  const awaitingIssue = useMemo(() => (rows ?? []).filter((r) => requisitionStatus(r) === 'REQUESTED').length, [rows]);
  const stockAlerts = useMemo(() => items.filter((t) => t.active && ['OUT', 'LOW'].includes(stockLevel(t))).length, [items]);

  if (rows === null) return <p>Loading…</p>;
  if (error) {
    return (
      <div>
        <ErrorCard msg={error} />
      </div>
    );
  }

  const tabs: { key: TabKey; label: string; icon: LucideIcon; badge?: number }[] = [
    { key: 'requisitions', label: 'Requisitions', icon: ClipboardList, badge: awaitingIssue },
    { key: 'issue', label: 'Issue (walk-in)', icon: PackagePlus },
    { key: 'stock', label: 'Stock & Alerts', icon: Boxes, badge: stockAlerts },
    { key: 'requests', label: 'Material Requests', icon: MessageSquarePlus, badge: pendingRequests },
    { key: 'bills', label: 'Bills / Received', icon: ReceiptText },
    { key: 'issued', label: 'Issued Register', icon: FileSpreadsheet },
    { key: 'fifo', label: 'Store Section', icon: Layers },
  ];

  return (
    <div>
      <nav className="store-tabs" aria-label="Store sections">
        {tabs.map((t) => (
          <button key={t.key} type="button" className={`store-tab${tab === t.key ? ' store-tab-active' : ''}`} onClick={() => setTab(t.key)}>
            <t.icon size={16} />
            {t.label}
            {!!t.badge && <span className="store-tab-badge">{t.badge}</span>}
          </button>
        ))}
      </nav>

      {tab === 'requisitions' && <RequisitionsTab rows={rows} items={items} reload={reloadAll} canDelete={isStore} />}
      {tab === 'issue' && <IssueTab items={items} reload={reloadAll} />}
      {tab === 'stock' && <StockTab items={items} canEdit={canEditItems} reload={loadItems} />}
      {tab === 'requests' && <MaterialRequestsPanel onChange={loadAlerts} />}
      {tab === 'bills' && <ReceiptsTab items={items} storeUnits={ownStores} reload={loadItems} />}
      {tab === 'issued' && <IssuedTab canDelete={isStore} onChange={reloadAll} />}
      {tab === 'fifo' && <StoreFifoTaxSection items={items} storeUnits={ownStores} requisitions={rows} canEditItems={canEditItems} onReload={reloadAll} />}
    </div>
  );
}
