'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { REGULAR_DAY_HOURS } from '@/lib/otWages';

// Day-end "Send to…": the worker spent part of the day at another site. The
// hours at this site come from the Hours column; whatever is left of the
// 8-hour day goes to the chosen group, whose head has to accept the move.
//
// The form opens as a small popover (portalled, fixed-position) so it neither
// stretches the table row nor gets clipped by the table's scroll box.
export default function SendWorkerButton({
  hoursHere,
  hoursLeft,
  targets,
  onSend,
}: {
  hoursHere: number; // this row's Hours column
  hoursLeft: number; // what's left of the worker's 8-hour day across all sites
  targets: { id: string; label: string }[];
  onSend: (toGroupId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [toGroupId, setToGroupId] = useState('');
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

  const canSend = hoursLeft > 1e-9;

  return (
    <>
      <button ref={btnRef} className="icon-btn" type="button" title="Worked at another site — send to…" onClick={() => setOpen((o) => !o)}>
        ↪
      </button>
      {open &&
        pos &&
        createPortal(
          <div ref={popRef} className="send-popover" style={{ top: pos.top, left: pos.left }}>
            <div className="send-popover-title">Worked at another site</div>
            {canSend ? (
              <>
                <label className="meta">Site / group</label>
                <select value={toGroupId} onChange={(e) => setToGroupId(e.target.value)} style={{ width: '100%' }}>
                  <option value="">Send to…</option>
                  {targets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <div className="meta" style={{ marginTop: 8 }}>
                  {hoursHere} h here (Hours column) — the remaining <strong>{hoursLeft} h</strong> of the {REGULAR_DAY_HOURS} h day go to the
                  other site.
                </div>
              </>
            ) : (
              <div className="meta">
                This worker already has the full {REGULAR_DAY_HOURS} h. First set the <strong>Hours</strong> column to the hours they worked
                here at your site — the rest of the day can then be sent.
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" type="button" onClick={() => setOpen(false)}>
                {canSend ? 'Cancel' : 'OK'}
              </button>
              {canSend && (
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={!toGroupId}
                  onClick={() => {
                    onSend(toGroupId);
                    setOpen(false);
                  }}
                >
                  Send
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
