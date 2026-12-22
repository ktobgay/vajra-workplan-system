'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const MAX_H = 280;

// A single type-to-search-and-pick field — replaces the old "separate search
// box above a plain <select>" pattern with one combined control.
//
// The list is rendered in a portal with fixed positioning, so a scrolling
// table (overflow: auto) can't clip it, and it opens upwards when there's no
// room below the field.
export function Combobox<T extends { id: string }>({
  sections,
  value,
  onSelect,
  getLabel,
  getSearchText,
  placeholder,
  emptyText,
  selectedIds,
  onToggle,
  isDisabled,
}: {
  sections: { label: string; options: T[] }[];
  value: string;
  onSelect: (id: string) => void;
  getLabel: (o: T) => string;
  getSearchText: (o: T) => string;
  placeholder: string;
  emptyText?: string;
  // Multi-select: pass the picked ids and a toggle — each option gets a tick
  // box and the list stays open while picking.
  selectedIds?: string[];
  onToggle?: (id: string) => void;
  // Options shown but not pickable (multi-select only).
  isDisabled?: (o: T) => boolean;
}) {
  const multi = !!onToggle;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = inputRef.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 12;
      const above = r.top - 12;
      const up = below < Math.min(MAX_H, 200) && above > below;
      setPos({
        left: r.left,
        width: Math.max(r.width, 220),
        ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
        maxHeight: Math.max(120, Math.min(MAX_H, up ? above : below)),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  const selected = multi ? undefined : sections.flatMap((s) => s.options).find((o) => o.id === value);
  const picked = new Set(selectedIds ?? []);
  const filteredSections = sections
    .map((s) => ({
      label: s.label,
      options: s.options.filter((o) => !query.trim() || getSearchText(o).toLowerCase().includes(query.trim().toLowerCase())),
    }))
    .filter((s) => s.options.length > 0);
  const showGroupLabels = sections.length > 1;

  return (
    <div className="combobox">
      <input
        ref={inputRef}
        type="text"
        value={open ? query : selected ? getLabel(selected) : query}
        placeholder={multi && picked.size > 0 ? `${picked.size} selected — search to add more…` : placeholder}
        onFocus={() => {
          setOpen(true);
          setQuery('');
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          if (!multi && value) onSelect('');
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => e.key === 'Escape' && inputRef.current?.blur()}
        style={{ width: '100%' }}
      />
      {open &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="combobox-list"
            style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight }}
            // Keep focus in the input while scrolling or clicking the list.
            onMouseDown={(e) => e.preventDefault()}
          >
            {filteredSections.length === 0 && <div className="combobox-empty">{emptyText || 'No matches.'}</div>}
            {filteredSections.map((sec) => (
              <div key={sec.label}>
                {showGroupLabels && sec.label && <div className="combobox-group">{sec.label}</div>}
                {sec.options.map((o) => {
                  if (multi) {
                    const disabled = !!isDisabled?.(o);
                    const on = picked.has(o.id);
                    return (
                      <div
                        key={o.id}
                        role="option"
                        aria-selected={on}
                        aria-disabled={disabled}
                        className={`combo-option combo-option-multi${on ? ' combo-option-selected' : ''}${disabled ? ' combo-option-disabled' : ''}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          if (!disabled) onToggle!(o.id);
                        }}
                      >
                        <input type="checkbox" checked={on} disabled={disabled} readOnly tabIndex={-1} />
                        <span>{getLabel(o)}</span>
                      </div>
                    );
                  }
                  return (
                  <div
                    key={o.id}
                    className={`combo-option${o.id === value ? ' combo-option-selected' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelect(o.id);
                      setQuery('');
                      setOpen(false);
                      inputRef.current?.blur();
                    }}
                  >
                    {getLabel(o)}
                  </div>
                  );
                })}
              </div>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}
