'use client';

import { useEffect } from 'react';

/**
 * Gives every dropdown (<select>) in the app the same styled list on
 * computers, instead of the plain list Windows draws. The <select> stays the
 * real control: picking sets its value and fires `change`, so each page's own
 * onChange works as before. Phones and tablets keep their own picker, which
 * suits touch better. Add data-native to a <select> to leave it alone.
 */
const SEARCH_FROM = 10; // long lists get a search box

type Item = { kind: 'group'; label: string } | { kind: 'option'; label: string; value: string; disabled: boolean; selected: boolean };

function itemsOf(sel: HTMLSelectElement): Item[] {
  const out: Item[] = [];
  for (const child of Array.from(sel.children)) {
    if (child instanceof HTMLOptGroupElement) {
      out.push({ kind: 'group', label: child.label });
      for (const o of Array.from(child.children)) if (o instanceof HTMLOptionElement && !o.hidden) out.push(opt(o, child.disabled));
    } else if (child instanceof HTMLOptionElement && !child.hidden) {
      out.push(opt(child, false));
    }
  }
  return out;
}
const opt = (o: HTMLOptionElement, groupDisabled: boolean): Item => ({
  kind: 'option',
  label: o.label || o.text,
  value: o.value,
  disabled: o.disabled || groupDisabled,
  selected: o.selected,
});

const usable = (sel: HTMLSelectElement) => !sel.multiple && sel.size <= 1 && !sel.disabled && !sel.hasAttribute('data-native');

export default function SelectEnhancer() {
  useEffect(() => {
    if (!window.matchMedia('(pointer: fine)').matches) return;

    let pop: HTMLDivElement | null = null;
    let owner: HTMLSelectElement | null = null;
    let active = -1; // index into the option buttons shown
    let buttons: HTMLButtonElement[] = [];

    const close = (refocus = false) => {
      pop?.remove();
      pop = null;
      const o = owner;
      owner = null;
      buttons = [];
      if (refocus) o?.focus();
    };

    const choose = (value: string) => {
      const sel = owner;
      close(true);
      if (!sel || sel.value === value) return;
      // The native setter, so React's onChange sees a real change.
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, value);
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const setActive = (i: number) => {
      if (!buttons.length) return;
      active = Math.max(0, Math.min(buttons.length - 1, i));
      buttons.forEach((b, n) => b.classList.toggle('is-active', n === active));
      buttons[active].scrollIntoView({ block: 'nearest' });
    };

    const place = () => {
      if (!pop || !owner) return;
      const r = owner.getBoundingClientRect();
      const width = Math.max(r.width, 180);
      pop.style.minWidth = `${width}px`;
      pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`;
      const below = window.innerHeight - r.bottom - 8;
      const above = r.top - 8;
      const openUp = below < 220 && above > below;
      const room = Math.max(140, Math.min(340, openUp ? above : below));
      pop.style.maxHeight = `${room}px`;
      pop.style.top = openUp ? '' : `${r.bottom + 4}px`;
      pop.style.bottom = openUp ? `${window.innerHeight - r.top + 4}px` : '';
    };

    const render = (filter: string) => {
      if (!pop || !owner) return;
      const list = pop.querySelector('.sel-pop-list') as HTMLDivElement;
      list.innerHTML = '';
      buttons = [];
      const q = filter.trim().toLowerCase();
      let pendingGroup: string | null = null;
      for (const it of itemsOf(owner)) {
        if (it.kind === 'group') {
          pendingGroup = it.label;
          continue;
        }
        if (q && !it.label.toLowerCase().includes(q)) continue;
        if (pendingGroup !== null) {
          const g = document.createElement('div');
          g.className = 'sel-pop-group';
          g.textContent = pendingGroup;
          list.appendChild(g);
          pendingGroup = null;
        }
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `sel-pop-item${it.selected ? ' is-selected' : ''}`;
        b.textContent = it.label || '\u00a0';
        b.disabled = it.disabled;
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', () => choose(it.value));
        list.appendChild(b);
        if (!it.disabled) buttons.push(b);
      }
      if (!buttons.length) {
        const none = document.createElement('div');
        none.className = 'sel-pop-empty';
        none.textContent = 'No matches';
        list.appendChild(none);
      }
      const sel = buttons.findIndex((b) => b.classList.contains('is-selected'));
      setActive(sel >= 0 ? sel : 0);
    };

    const open = (sel: HTMLSelectElement) => {
      close();
      owner = sel;
      pop = document.createElement('div');
      pop.className = 'sel-pop';
      pop.setAttribute('role', 'listbox');
      // The list sits on <body>, so to a popover holding the <select> a click
      // in it looks like a click outside, which would close that popover
      // before the choice is made.
      pop.addEventListener('mousedown', (e) => e.stopPropagation());
      const count = itemsOf(sel).filter((i) => i.kind === 'option').length;
      let search: HTMLInputElement | null = null;
      if (count >= SEARCH_FROM) {
        search = document.createElement('input');
        search.className = 'sel-pop-search';
        search.placeholder = 'Search…';
        search.addEventListener('input', () => render(search!.value));
        search.addEventListener('keydown', onKey);
        pop.appendChild(search);
      }
      const list = document.createElement('div');
      list.className = 'sel-pop-list';
      pop.appendChild(list);
      document.body.appendChild(pop);
      render('');
      place();
      (search ?? sel).focus();
    };

    function onKey(e: KeyboardEvent) {
      if (!pop) return;
      if (e.key === 'ArrowDown') setActive(active + 1);
      else if (e.key === 'ArrowUp') setActive(active - 1);
      else if (e.key === 'Home') setActive(0);
      else if (e.key === 'End') setActive(buttons.length - 1);
      else if (e.key === 'Enter') buttons[active]?.click();
      else if (e.key === 'Escape' || e.key === 'Tab') {
        close(e.key === 'Escape');
        if (e.key === 'Tab') return;
      } else return;
      e.preventDefault();
      e.stopPropagation();
    }

    const onMouseDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (pop && pop.contains(t)) return;
      const sel = t instanceof HTMLSelectElement ? t : null;
      if (sel && e.button === 0 && usable(sel)) {
        e.preventDefault(); // no native list
        if (owner === sel) close(true);
        else open(sel);
        return;
      }
      close();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (pop) {
        if (e.target === owner) onKey(e);
        return;
      }
      const sel = e.target instanceof HTMLSelectElement ? e.target : null;
      if (sel && usable(sel) && (e.key === ' ' || e.key === 'Enter' || (e.altKey && e.key === 'ArrowDown') || e.key === 'F4')) {
        e.preventDefault();
        open(sel);
      }
    };

    const onScroll = (e: Event) => {
      if (pop && !(e.target instanceof Node && pop.contains(e.target))) place();
    };
    const onResize = () => close();

    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      close();
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  return null;
}
