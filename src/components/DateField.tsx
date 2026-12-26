'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';

// Modern popover date / month pickers used in place of the browser's native
// <input type="date|month">. Values are plain strings: 'YYYY-MM-DD' / 'YYYY-MM'.

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const todayIso = () => {
  const t = new Date();
  return iso(t.getFullYear(), t.getMonth(), t.getDate());
};

const POP_W = 296;
const POP_H = 380;

/**
 * Popover open/close with outside-click + Escape. The popover is rendered in
 * a portal with fixed positioning so scrolling tables (overflow: auto) can't
 * clip it; it flips left/up when it would run off the screen.
 */
function usePopover() {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - POP_W - 8));
      const below = r.bottom + 8;
      const top = below + POP_H > window.innerHeight && r.top - POP_H - 8 > 0 ? r.top - POP_H - 8 : below;
      setPos({ top, left });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // A render function, not a component, so the popover isn't remounted on every render.
  const popover = (children: ReactNode) =>
    open && typeof document !== 'undefined'
      ? createPortal(
          <div ref={popRef} className="calendar-popover calendar-popover-fixed" style={{ top: pos.top, left: pos.left }}>
            {children}
          </div>,
          document.body
        )
      : null;
  return { open, setOpen, ref, popover };
}

function Trigger({ label, empty, disabled, onClick, title }: { label: string; empty: boolean; disabled?: boolean; onClick: () => void; title?: string }) {
  return (
    <button type="button" className={`date-field-trigger${empty ? ' empty' : ''}`} disabled={disabled} onClick={onClick} title={title}>
      <CalendarDays size={16} strokeWidth={2} className="date-field-icon" />
      <span>{label}</span>
    </button>
  );
}

export function DateField({
  value,
  onChange,
  min,
  max,
  placeholder = 'Pick a date',
  clearable = false,
  disabled,
  title,
  availableDates,
}: {
  value: string;
  onChange: (v: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  title?: string;
  availableDates?: Set<string>;
}) {
  const { open, setOpen, ref, popover } = usePopover();
  const base = value ? new Date(`${value}T00:00:00`) : new Date();
  const [vy, setVy] = useState(base.getFullYear());
  const [vm, setVm] = useState(base.getMonth());
  const [mode, setMode] = useState<'days' | 'months'>('days');

  useEffect(() => {
    if (!open) return;
    // Nothing picked: open on today, or on the allowed dates when today isn't one of them.
    const now = todayIso();
    const start = value || (min && now < min ? min : max && now > max ? max : now);
    const d = new Date(`${start}T00:00:00`);
    setVy(d.getFullYear());
    setVm(d.getMonth());
    setMode('days');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const shift = (delta: number) => {
    if (mode === 'months') return setVy((y) => y + delta);
    const d = new Date(vy, vm + delta, 1);
    setVy(d.getFullYear());
    setVm(d.getMonth());
  };

  const first = (new Date(vy, vm, 1).getDay() + 6) % 7;
  const cells: { date: string; day: number; outside: boolean }[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(vy, vm, 1 - first + i);
    cells.push({ date: iso(d.getFullYear(), d.getMonth(), d.getDate()), day: d.getDate(), outside: d.getMonth() !== vm });
  }
  const today = todayIso();
  const outOfRange = (d: string) => (!!min && d < min) || (!!max && d > max);
  const pick = (d: string) => {
    onChange(d);
    setOpen(false);
  };

  const label = value
    ? new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(`${value}T00:00:00`))
    : placeholder;

  return (
    <div className="date-field" ref={ref}>
      <Trigger label={label} empty={!value} disabled={disabled} title={title} onClick={() => setOpen((o) => !o)} />
      {popover(
        <>
          <div className="calendar-header">
            <button type="button" className="calendar-nav-btn" onClick={() => shift(-1)} aria-label="Previous">
              <ChevronLeft size={15} />
            </button>
            <button type="button" className="calendar-title-btn" onClick={() => setMode((m) => (m === 'days' ? 'months' : 'days'))}>
              {mode === 'days' ? `${new Intl.DateTimeFormat('en-GB', { month: 'long' }).format(new Date(vy, vm, 1))} ${vy}` : vy}
            </button>
            <button type="button" className="calendar-nav-btn" onClick={() => shift(1)} aria-label="Next">
              <ChevronRight size={15} />
            </button>
          </div>
          {mode === 'months' ? (
            <div className="calendar-months">
              {MONTHS.map((m, i) => (
                <button
                  key={m}
                  type="button"
                  className={`calendar-month${i === vm ? ' selected' : ''}`}
                  onClick={() => {
                    setVm(i);
                    setMode('days');
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
          ) : (
            <>
              <div className="calendar-weekdays">
                {WEEKDAYS.map((w) => (
                  <span key={w}>{w}</span>
                ))}
              </div>
              <div className="calendar-grid">
                {cells.map((c) => {
                  const cls = ['calendar-day'];
                  // With set limits, days of the next month that can be picked look like the others.
                  if (c.outside && !(min && max && !outOfRange(c.date))) cls.push('outside');
                  if (c.date === today) cls.push('today');
                  if (c.date === value) cls.push('selected');
                  return (
                    <button key={c.date} type="button" className={cls.join(' ')} disabled={outOfRange(c.date)} onClick={() => pick(c.date)}>
                      {c.day}
                      {availableDates?.has(c.date) && <span className="cal-dot" />}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <div className="calendar-footer">
            {clearable ? (
              <button type="button" onClick={() => pick('')}>
                Clear
              </button>
            ) : (
              <span />
            )}
            <button type="button" disabled={outOfRange(today)} onClick={() => pick(today)}>
              Today
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function MonthField({
  value,
  onChange,
  disabled,
  title,
}: {
  value: string; // YYYY-MM
  onChange: (v: string) => void;
  disabled?: boolean;
  title?: string;
}) {
  const { open, setOpen, ref, popover } = usePopover();
  const [vy, setVy] = useState(() => Number(value.slice(0, 4)) || new Date().getFullYear());
  useEffect(() => {
    if (open) setVy(Number(value.slice(0, 4)) || new Date().getFullYear());
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const label = /^\d{4}-\d{2}$/.test(value)
    ? new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(new Date(Number(value.slice(0, 4)), Number(value.slice(5)) - 1, 1))
    : 'Pick a month';
  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
  };

  return (
    <div className="date-field" ref={ref}>
      <Trigger label={label} empty={!value} disabled={disabled} title={title} onClick={() => setOpen((o) => !o)} />
      {popover(
        <>
          <div className="calendar-header">
            <button type="button" className="calendar-nav-btn" onClick={() => setVy((y) => y - 1)} aria-label="Previous year">
              <ChevronLeft size={15} />
            </button>
            <strong>{vy}</strong>
            <button type="button" className="calendar-nav-btn" onClick={() => setVy((y) => y + 1)} aria-label="Next year">
              <ChevronRight size={15} />
            </button>
          </div>
          <div className="calendar-months">
            {MONTHS.map((m, i) => {
              const v = `${vy}-${pad(i + 1)}`;
              const cls = ['calendar-month'];
              if (v === value) cls.push('selected');
              if (v === thisMonth) cls.push('today');
              return (
                <button key={m} type="button" className={cls.join(' ')} onClick={() => pick(v)}>
                  {m}
                </button>
              );
            })}
          </div>
          <div className="calendar-footer">
            <span />
            <button type="button" onClick={() => pick(thisMonth)}>
              This month
            </button>
          </div>
        </>
      )}
    </div>
  );
}
