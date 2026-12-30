'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Boxes, HardHat, PackagePlus, UsersRound, type LucideIcon } from 'lucide-react';
import { ErrorCard } from '@/components/store/shared';
import BalanceTab from '@/components/safety/BalanceTab';
import MoveForm from '@/components/safety/MoveForm';
import PeopleTab from '@/components/safety/PeopleTab';
import { deleteEntry, EntryTable } from '@/components/safety/shared';
import type { SafetyMovementRow, SafetyStoreData } from '@/lib/safetyStoreTypes';

type TabKey = 'issue' | 'receive' | 'balance' | 'people';
const TABS: { key: TabKey; label: string; icon: LucideIcon }[] = [
  { key: 'issue', label: 'Issue PPE', icon: HardHat },
  { key: 'receive', label: 'Receive', icon: PackagePlus },
  { key: 'balance', label: 'Balance record', icon: Boxes },
  { key: 'people', label: 'Issued per person', icon: UsersRound },
];
const RECENT = 50;

/** Safety Store (VCSC-2): the Construction & Safety Supervision head receives and issues PPE here. */
export default function SafetyStorePage() {
  const [tab, setTabState] = useState<TabKey>('issue');
  const [data, setData] = useState<SafetyStoreData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (TABS.some((x) => x.key === t)) setTabState(t as TabKey);
  }, []);
  const setTab = (t: TabKey) => {
    setTabState(t);
    window.history.replaceState(null, '', `?tab=${t}`);
  };

  const load = useCallback(async () => {
    const res = await fetch('/api/safety-store', { cache: 'no-store' }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    if (!res?.ok) return setError(d?.error || 'Could not load the Safety Store.');
    setError('');
    setData(d);
    window.dispatchEvent(new Event('safety-store-changed'));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function remove(m: SafetyMovementRow) {
    const problem = await deleteEntry(m);
    if (problem === null) return;
    await load();
    setError(problem);
  }

  if (!data) return error ? <ErrorCard msg={error} /> : <p>Loading…</p>;
  const alerts = data.items.filter((i) => i.active && (i.level === 'OUT' || i.level === 'LOW')).length;
  const kind = tab === 'issue' ? 'ISSUE' : 'RECEIVE';
  const entries = data.movements.filter((m) => m.kind === kind);

  return (
    <div>
      <nav className="store-tabs" aria-label="Safety Store sections">
        {TABS.map((t) => (
          <button key={t.key} type="button" className={`store-tab${tab === t.key ? ' store-tab-active' : ''}`} aria-current={tab === t.key ? 'page' : undefined} onClick={() => setTab(t.key)}>
            <t.icon size={16} />
            {t.label}
            {t.key === 'balance' && alerts > 0 && (
              <span className="store-tab-badge" title={`${alerts} out of stock or low`}>
                {alerts}
              </span>
            )}
          </button>
        ))}
        <Link href="/master-data?tab=safety" className="store-tab" style={{ marginLeft: 'auto', textDecoration: 'none' }}>
          Items and min. levels
        </Link>
      </nav>
      <ErrorCard msg={error} />

      {(tab === 'issue' || tab === 'receive') && (
        <>
          <MoveForm key={kind} kind={kind} items={data.items} people={data.people} onSaved={load} />
          <div className="card">
            <h3 style={{ marginTop: 0 }}>{kind === 'ISSUE' ? 'Latest issues' : 'Latest receipts'}</h3>
            <EntryTable rows={entries.slice(0, RECENT)} person={kind === 'ISSUE'} empty={kind === 'ISSUE' ? 'No PPE has been issued yet.' : 'Nothing has been received yet.'} onDelete={remove} />
            {entries.length > RECENT && <p className="meta">Showing the latest {RECENT}. {kind === 'ISSUE' ? 'Issued per person has all of them.' : 'Each item’s record in the Balance record has all of them.'}</p>}
          </div>
        </>
      )}
      {tab === 'balance' && <BalanceTab items={data.items} movements={data.movements} onDelete={remove} />}
      {tab === 'people' && <PeopleTab people={data.people} movements={data.movements} onDelete={remove} />}
    </div>
  );
}
