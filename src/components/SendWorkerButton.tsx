'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { REGULAR_DAY_HOURS, shareToHours } from '@/lib/otWages';

// Day-end "Send to…": the worker actually worked (all or part of the day) at
// another site. The sending head enters the hours the worker worked at *their
// own* site (the one thing they know); the rest of the day's hours go to the
// chosen group. The daily wage stays 1 in total across sites; the receiving
// group's head has to accept the move.
//
// The form opens as a small popover (portalled, fixed-position) so it neither
// stretches the table row nor gets clipped by the table's scroll box.
export default function SendWorkerButton({
  share,
  targets,
  onSend,
}: {
  share: number; // the part of the day this row still holds (0–1)
  targets: { id: string; label: string }[];
  onSend: (toGroupId: string, share: number) => void;
}) {
  const available = shareToHours(share);
  const [open, setOpen] = useState(false);
  const [toGroupId, setToGroupId] = useState('');
  const [hoursHere, setHoursHere] = useState('0');
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = 300;
    setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8)) });
  };

  useEffect(() => {
    if (!open) return;
    place();
    const close = (e: MouseEvent) => {
      if (popRef.current?.contains(e.target as Node) || btnRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    document.addEventListener('mousedown', close);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      document.removeEventListener('mousedown', close);
    };
  }, [open]);

  const here = Number(hoursHere);
  const sent = available - here; // hours that go to the other site
  const valid = !!toGroupId && hoursHere !== '' && here >= 0 && sent > 1e-9;

  return (
    <>
      <button
        ref={btnRef}
        className="icon-btn"
        type="button"
        title="Worked at another site — send to…"
        onClick={() => {
          setHoursHere('0');
          setOpen((o) => !o);
        }}
      >
        ↪
      </button>
      {open &&
        pos &&
        createPortal(
          <div ref={popRef} className="send-popover" style={{ top: pos.top, left: pos.left }}>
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
            <label className="meta" style={{ marginTop: 10 }}>
              Hours worked here, at your site (of {available} h)
            </label>
            <input
              type="number"
              min={0}
              step={0.5}
              max={available}
              value={hoursHere}
              onChange={(e) => setHoursHere(e.target.value)}
              style={{ width: '100%' }}
            />
            <div className="meta" style={{ marginTop: 4 }}>
              {valid || (toGroupId === '' && sent > 0)
                ? `${shareToHours(sent / REGULAR_DAY_HOURS)} h will be sent to the other site.`
                : here >= available
                ? 'Worked the whole day here — nothing to send.'
                : ''}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" type="button" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button
                className="btn btn-primary"
                type="button"
                disabled={!valid}
                onClick={() => {
                  onSend(toGroupId, sent / REGULAR_DAY_HOURS);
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
