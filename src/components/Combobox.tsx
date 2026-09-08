'use client';

import { useState } from 'react';

// A single type-to-search-and-pick field — replaces the old "separate search
// box above a plain <select>" pattern with one combined control.
export function Combobox<T extends { id: string }>({
  sections,
  value,
  onSelect,
  getLabel,
  getSearchText,
  placeholder,
  emptyText,
}: {
  sections: { label: string; options: T[] }[];
  value: string;
  onSelect: (id: string) => void;
  getLabel: (o: T) => string;
  getSearchText: (o: T) => string;
  placeholder: string;
  emptyText?: string;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const selected = sections.flatMap((s) => s.options).find((o) => o.id === value);
  const filteredSections = sections
    .map((s) => ({
      label: s.label,
      options: s.options.filter((o) => !query.trim() || getSearchText(o).toLowerCase().includes(query.trim().toLowerCase())),
    }))
    .filter((s) => s.options.length > 0);
  const showGroupLabels = sections.length > 1;

  return (
    <div style={{ position: 'relative', flex: '1 1 260px', minWidth: 220 }}>
      <input
        type="text"
        value={open ? query : selected ? getLabel(selected) : query}
        placeholder={placeholder}
        onFocus={() => {
          setOpen(true);
          setQuery('');
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          if (value) onSelect('');
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        style={{ width: '100%' }}
      />
      {open && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            zIndex: 20,
            background: 'var(--bg-card)',
            border: '1px solid var(--border)',
            borderRadius: 8,
            marginTop: 4,
            maxHeight: 280,
            overflowY: 'auto',
            boxShadow: '0 6px 16px rgba(0,0,0,0.15)',
          }}
        >
          {filteredSections.length === 0 && (
            <div style={{ padding: '9px 12px', color: 'var(--text-muted)', fontSize: 13 }}>{emptyText || 'No matches.'}</div>
          )}
          {filteredSections.map((sec) => (
            <div key={sec.label}>
              {showGroupLabels && (
                <div
                  style={{
                    padding: '5px 12px',
                    fontSize: 11,
                    fontWeight: 700,
                    letterSpacing: '0.03em',
                    textTransform: 'uppercase',
                    color: 'var(--text-muted)',
                  }}
                >
                  {sec.label}
                </div>
              )}
              {sec.options.map((o) => (
                <div
                  key={o.id}
                  className="combo-option"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSelect(o.id);
                    setQuery('');
                    setOpen(false);
                  }}
                  style={{ padding: '8px 12px', cursor: 'pointer', fontSize: 13.5 }}
                >
                  {getLabel(o)}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
