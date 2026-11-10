'use client';

import { useState } from 'react';

// Day-end "Send to…": the worker actually worked (all or part of the day) at
// another site — pick that group and how much of the day was spent there. The
// worker's daily wage stays 1 in total; the receiving group's head has to
// accept the move.
export default function SendWorkerButton({
  share,
  targets,
  onSend,
}: {
  share: number; // the part of the day this row still holds (0–1)
  targets: { id: string; label: string }[];
  onSend: (toGroupId: string, share: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [toGroupId, setToGroupId] = useState('');
  const [pct, setPct] = useState(String(Math.round(share * 100)));

  if (!open) {
    return (
      <button className="icon-btn" type="button" title="Worked at another site — send to…" onClick={() => setOpen(true)}>
        ↪
      </button>
    );
  }

  const sent = Number(pct) / 100;
  const valid = !!toGroupId && sent > 0 && sent <= share + 1e-9;
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <select value={toGroupId} onChange={(e) => setToGroupId(e.target.value)} style={{ maxWidth: 220 }}>
        <option value="">Send to…</option>
        {targets.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
      <input
        type="number"
        min={1}
        max={Math.round(share * 100)}
        value={pct}
        onChange={(e) => setPct(e.target.value)}
        style={{ width: 60 }}
        title="% of the day spent there"
      />
      <span className="meta">%</span>
      <button
        className="btn btn-primary"
        type="button"
        disabled={!valid}
        onClick={() => {
          onSend(toGroupId, sent);
          setOpen(false);
        }}
      >
        Send
      </button>
      <button className="btn btn-secondary" type="button" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </span>
  );
}
