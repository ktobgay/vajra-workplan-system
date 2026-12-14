'use client';

import { ArrowLeft, ChevronRight, LayoutGrid, MapPin } from 'lucide-react';
import type { Scope, SiteOption } from './SiteScopeBar';

export type UnitOption = { id: string; name: string; type: string; count: number; siteCount: number; color?: string };

const TYPE_LABEL: Record<string, string> = { DIVISION: 'Division', SECTION: 'Section', UNIT: 'Unit' };

/**
 * Two-step picker: divisions/sections/units first; open one to see its own
 * sites. `unit` null = the unit list (showing every group below).
 */
export default function UnitSiteBar({
  units,
  unit,
  onUnit,
  sites,
  site,
  onSite,
  scope,
  onScopeChange,
  ownLabel = 'My section',
}: {
  units: UnitOption[];
  unit: string | null;
  onUnit: (id: string | null) => void;
  sites: SiteOption[];
  site: string;
  onSite: (key: string) => void;
  scope?: Scope;
  onScopeChange?: (s: Scope) => void;
  ownLabel?: string;
}) {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const current = units.find((u) => u.id === unit) ?? null;
  const total = units.reduce((n, u) => n + u.count, 0);

  return (
    <div className="site-scope">
      {scope && onScopeChange && !current && (
        <div className="scope-toggle" role="tablist" aria-label="Whose groups to show">
          {(
            [
              ['mine', ownLabel],
              ['all', 'Everyone'],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" role="tab" aria-selected={scope === value} className={scope === value ? 'is-active' : ''} onClick={() => onScopeChange(value)}>
              {label}
            </button>
          ))}
        </div>
      )}

      {!current ? (
        units.length > 1 && (
          <div className="site-cards">
            <button type="button" className="site-card is-active" onClick={() => onUnit(null)} aria-pressed>
              <LayoutGrid size={16} aria-hidden="true" />
              <span className="site-card-name">All units</span>
              <span className="site-card-count">{plural(total, 'group', 'groups')}</span>
            </button>
            {units.map((u) => (
              <button key={u.id} type="button" className="site-card unit-card" onClick={() => onUnit(u.id)} title={`${u.name} — open to see its sites`}>
                <span className="unit-dot" style={{ background: u.color || 'var(--color-primary-green)' }} aria-hidden="true" />
                <span className="site-card-name">{u.name}</span>
                <span className="site-card-count">
                  {TYPE_LABEL[u.type] ?? 'Unit'} · {plural(u.siteCount, 'site', 'sites')}
                </span>
                <ChevronRight size={16} className="unit-chevron" aria-hidden="true" />
              </button>
            ))}
          </div>
        )
      ) : (
        <>
          <div className="unit-crumb">
            <button type="button" className="unit-back" onClick={() => onUnit(null)}>
              <ArrowLeft size={15} /> All units
            </button>
            <span className="unit-dot" style={{ background: current.color || 'var(--color-primary-green)' }} aria-hidden="true" />
            <strong>{current.name}</strong>
            <span className="meta">{plural(current.siteCount, 'site', 'sites')}</span>
          </div>
          {sites.length > 1 && (
            <div className="site-cards">
              <button type="button" className={`site-card ${site === 'all' ? 'is-active' : ''}`} onClick={() => onSite('all')}>
                <LayoutGrid size={16} aria-hidden="true" />
                <span className="site-card-name">All sites</span>
                <span className="site-card-count">{plural(current.count, 'group', 'groups')}</span>
              </button>
              {sites.map((s) => (
                <button key={s.key} type="button" className={`site-card ${site === s.key ? 'is-active' : ''}`} onClick={() => onSite(s.key)} title={s.label}>
                  <MapPin size={16} aria-hidden="true" />
                  <span className="site-card-name">{s.label}</span>
                  <span className="site-card-count">{plural(s.count, 'group', 'groups')}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
