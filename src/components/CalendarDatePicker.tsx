'use client';

import { useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';

const WEEKDAY_LABELS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function pad(n: number) {
  return String(n).padStart(2, '0');
}
function toISODate(y: number, m: number, d: number) {
  return `${y}-${pad(m + 1)}-${pad(d)}`;
}

type Cell = { date: string; day: number; outside: boolean };

// A small popover month-grid date picker — value/onChange work in plain
// 'YYYY-MM-DD' (no time/timezone component, so callers comparing against a
// genuinely UTC-midnight-anchored date string should compare against just
// the first 10 characters, same as this component's own `date` values).
// `availableDates` (also 'YYYY-MM-DD') get a small dot marker so it's
// obvious at a glance which days actually have something to show.
export function CalendarDatePicker({
  value,
  onChange,
  availableDates,
  placeholder = 'All days',
}: {
  value: string;
  onChange: (v: string) => void;
  availableDates?: Set<string>;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const initial = value ? new Date(`${value}T00:00:00`) : new Date();
  const [viewYear, setViewYear] = useState(initial.getFullYear());
  const [viewMonth, setViewMonth] = useState(initial.getMonth());
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  useEffect(() => {
    if (!open) return;
    const d = value ? new Date(`${value}T00:00:00`) : new Date();
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const today = new Date();
  const todayStr = toISODate(today.getFullYear(), today.getMonth(), today.getDate());

  function goMonth(delta: number) {
    let m = viewMonth + delta;
    let y = viewYear;
    if (m < 0) {
      m = 11;
      y -= 1;
    } else if (m > 11) {
      m = 0;
      y += 1;
    }
    setViewMonth(m);
    setViewYear(y);
  }

  // Monday-first 6-week grid, same weekly convention as the rest of the app
  // (mondayOf() in weeklyExpense.ts).
  const firstOfMonth = new Date(viewYear, viewMonth, 1);
  const firstWeekday = (firstOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate();

  const cells: Cell[] = [];
  for (let i = firstWeekday - 1; i >= 0; i--) {
    const day = daysInPrevMonth - i;
    let m = viewMonth - 1;
    let y = viewYear;
    if (m < 0) {
      m = 11;
      y -= 1;
    }
    cells.push({ date: toISODate(y, m, day), day, outside: true });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({ date: toISODate(viewYear, viewMonth, day), day, outside: false });
  }
  let nextDay = 1;
  while (cells.length < 42) {
    let m = viewMonth + 1;
    let y = viewYear;
    if (m > 11) {
      m = 0;
      y += 1;
    }
    cells.push({ date: toISODate(y, m, nextDay), day: nextDay, outside: true });
    nextDay++;
  }

  const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(new Date(viewYear, viewMonth, 1));
  const triggerLabel = value
    ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(`${value}T00:00:00`))
    : placeholder;

  return (
    <div className="date-field" ref={ref}>
      <button type="button" className={`date-field-trigger${value ? '' : ' empty'}`} onClick={() => setOpen((o) => !o)}>
        <CalendarDays size={16} strokeWidth={2} className="date-field-icon" />
        <span>{triggerLabel}</span>
      </button>
      {open && (
        <div className="calendar-popover">
          <div className="calendar-header">
            <button type="button" className="calendar-nav-btn" title="Previous month" onClick={() => goMonth(-1)}>
              <ChevronLeft size={15} />
            </button>
            <strong>{monthLabel}</strong>
            <button type="button" className="calendar-nav-btn" title="Next month" onClick={() => goMonth(1)}>
              <ChevronRight size={15} />
            </button>
          </div>
          <div className="calendar-weekdays">
            {WEEKDAY_LABELS.map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
          <div className="calendar-grid">
            {cells.map((c) => {
              const hasData = availableDates?.has(c.date);
              const classes = ['calendar-day'];
              if (c.outside) classes.push('outside');
              if (c.date === todayStr) classes.push('today');
              if (c.date === value) classes.push('selected');
              return (
                <button
                  key={c.date}
                  type="button"
                  className={classes.join(' ')}
                  onClick={() => {
                    onChange(c.date);
                    setOpen(false);
                  }}
                >
                  {c.day}
                  {hasData && <span className="cal-dot" />}
                </button>
              );
            })}
          </div>
          <div className="calendar-footer">
            <button
              type="button"
              onClick={() => {
                onChange('');
                setOpen(false);
              }}
            >
              All days
            </button>
            <button
              type="button"
              onClick={() => {
                const t = new Date();
                setViewYear(t.getFullYear());
                setViewMonth(t.getMonth());
                onChange(toISODate(t.getFullYear(), t.getMonth(), t.getDate()));
                setOpen(false);
              }}
            >
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
