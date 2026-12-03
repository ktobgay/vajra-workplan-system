'use client';

import { MapPin, LayoutGrid } from 'lucide-react';

export type SiteOption = { key: string; label: string; count: number };
export type Scope = 'mine' | 'all';

/** Key a site by its shared Topic when there is one, otherwise by its plain name. */
export function siteKeyOf(topicId: string | null | undefined, label: string | null | undefined): string {
  return topicId ? `topic:${topicId}` : `name:${(label || '').trim().toLowerCase()}`;
}

/** Build the site cards from a list of rows, in first-seen order. */
export function buildSiteOptions<T>(rows: T[], keyOf: (r: T) => string, labelOf: (r: T) => string): SiteOption[] {
  const map = new Map<string, SiteOption>();
  for (const r of rows) {
    const key = keyOf(r);
    const existing = map.get(key);
    if (existing) existing.count += 1;
    else map.set(key, { key, label: labelOf(r) || 'No site', count: 1 });
  }
  return Array.from(map.values());
}

export default function SiteScopeBar({
  sites,
  selected,
  onSelect,
  scope,
  onScopeChange,
  ownLabel = 'My section',
  countLabel = ['entry', 'entries'],
}: {
  sites: SiteOption[];
  selected: string;
  onSelect: (key: string) => void;
  scope?: Scope;
  onScopeChange?: (s: Scope) => void;
  ownLabel?: string;
  countLabel?: [string, string];
}) {
  const total = sites.reduce((n, s) => n + s.count, 0);
  const plural = (n: number) => `${n} ${n === 1 ? countLabel[0] : countLabel[1]}`;

  return (
    <div className="site-scope">
      {scope && onScopeChange && (
        <div className="scope-toggle" role="tablist" aria-label="Whose entries to show">
          {(
            [
              ['mine', ownLabel],
              ['all', 'Everyone'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={scope === value}
              className={scope === value ? 'is-active' : ''}
              onClick={() => onScopeChange(value)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {sites.length > 1 && (
        <div className="site-cards">
          <button type="button" className={`site-card ${selected === 'all' ? 'is-active' : ''}`} onClick={() => onSelect('all')}>
            <LayoutGrid size={16} aria-hidden="true" />
            <span className="site-card-name">All sites</span>
            <span className="site-card-count">{plural(total)}</span>
          </button>
          {sites.map((s) => (
            <button
              key={s.key}
              type="button"
              className={`site-card ${selected === s.key ? 'is-active' : ''}`}
              onClick={() => onSelect(s.key)}
              title={s.label}
            >
              <MapPin size={16} aria-hidden="true" />
              <span className="site-card-name">{s.label}</span>
              <span className="site-card-count">{plural(s.count)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
