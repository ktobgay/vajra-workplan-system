'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { REGULAR_DAY_HOURS } from '@/lib/otWages';

// Day-end "Send to…": the worker spent part of the day, or only their
// overtime, at another site. The hours at this site come from the Regular
// Hours column; whatever is left of the 8-hour day goes to the chosen group
// (nothing left, or "OT only" = a line with 0 regular hours for the OT done
// there). The receiving group's head has to accept the move.
//
// The form opens as a small popover (portalled, fixed-position) so it neither
// stretches the table row nor gets clipped by the table's scroll box. It opens
// upwards when there isn't room below the button, and scrolls inside itself
// on a very short screen.
export default function SendWorkerButton({
  hoursHere,
  hoursLeft,
  targets,
  onSend,
}: {
  hoursHere: number; // this row's Hours column
  hoursLeft: number; // what's left of the worker's 8-hour day across all sites
  targets: { id: string; label: string }[];
  onSend: (toGroupId: string, opts: { otOnly: boolean; otHours: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [toGroupId, setToGroupId] = useState('');
  const [otOnly, setOtOnly] = useState(false);
  const [otHours, setOtHours] = useState('');
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = 300;
    const margin = 8;
    const h = popRef.current?.scrollHeight ?? 360;
    const below = window.innerHeight - r.bottom - 6 - margin;
    const above = r.top - 6 - margin;
    // Below if it fits (or there's more room below), else above the button.
    const up = h > below && above > below;
    const room = up ? above : below;
    const shown = Math.min(h, room);
    setPos({
      top: up ? r.top - 6 - shown : r.bottom + 6,
      left: Math.max(margin, Math.min(r.right - width, window.innerWidth - width - margin)),
      maxHeight: Math.max(160, room),
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    place();
    // Measure again once the popover is on screen and its real height is known.
    const raf = requestAnimationFrame(place);
    const close = (e: MouseEvent) => {
      if (popRef.current?.contains(e.target as Node) || btnRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    document.addEventListener('mousedown', close);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      document.removeEventListener('mousedown', close);
    };
  }, [open]);

  const hasRegularLeft = hoursLeft > 1e-9;
  const sendingOtOnly = !hasRegularLeft || otOnly;

  return (
    <>
      <button
        ref={btnRef}
        className="icon-btn"
        type="button"
        title="Worked (or did OT) at another site — send to…"
        onClick={() => {
          setOtOnly(false);
          setOtHours('');
          setOpen((o) => !o);
        }}
      >
        ↪
      </button>
      {open &&
        pos &&
        createPortal(
          <div ref={popRef} className="send-popover" style={{ top: pos.top, left: pos.left, maxHeight: pos.maxHeight, overflowY: 'auto' }}>
            <div className="send-popover-title">Worked at another site</div>
            <label className="meta">Site / group</label>
            <select value={toGroupId} onChange={(e) => setToGroupId(e.target.value)} style={{ width: '100%' }}>
              <option value="">Send to…</option>
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
            {hasRegularLeft && (
              <label className="meta" style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={otOnly} onChange={(e) => setOtOnly(e.target.checked)} />
                Only OT there (no regular hours)
              </label>
            )}
            <div className="meta" style={{ marginTop: 8 }}>
              {sendingOtOnly ? (
                <>
                  {hoursHere} h regular here — only the <strong>overtime</strong> done at the other site is sent (0 regular hours there).
                </>
              ) : (
                <>
                  {hoursHere} h here (Regular Hours) — the remaining <strong>{hoursLeft} h</strong> of the {REGULAR_DAY_HOURS} h day go to the
                  other site.
                </>
              )}
            </div>
            <label className="meta" style={{ marginTop: 10 }}>
              OT hours at that site {sendingOtOnly ? '' : '(if any)'} — optional, their head can enter it too
            </label>
            <input type="number" min={0} step={0.5} value={otHours} onChange={(e) => setOtHours(e.target.value)} style={{ width: '100%' }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" type="button" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button
                className="btn btn-primary"
                type="button"
                disabled={!toGroupId || (otHours !== '' && Number(otHours) < 0)}
                onClick={() => {
                  onSend(toGroupId, { otOnly: sendingOtOnly, otHours });
                  setOpen(false);
                }}
              >
                Send
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
