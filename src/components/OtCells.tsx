'use client';

import { useEffect, useRef, useState } from 'react';
import { otHoursSplit } from '@/lib/otWages';

export type OtParts = { otNormalHours: string; otOddHours: string };

/**
 * Day-end Normal OT / Odd OT hour inputs plus their total (OT Hrs) — three
 * table cells. Saving sends both parts; the server stores the total and the
 * odd part. Older rows saved as a total only show the automatic split.
 */
export default function OtCells({ otHours, otOddHours, editable, onSave }: { otHours: number | null; otOddHours: number | null; editable: boolean; onSave: (parts: OtParts) => void }) {
  const split = otHoursSplit(otHours, otOddHours);
  // 0 shows as blank, so typing into an empty part doesn't give '02'.
  const initial = { normal: split.normal ? String(split.normal) : '', odd: split.odd ? String(split.odd) : '' };
  const normalRef = useRef<HTMLInputElement>(null);
  const oddRef = useRef<HTMLInputElement>(null);
  const [normal, setNormal] = useState(initial.normal);
  const [odd, setOdd] = useState(initial.odd);
  useEffect(() => {
    // A reload must not wipe what's being typed in either box.
    if (document.activeElement === normalRef.current || document.activeElement === oddRef.current) return;
    setNormal(initial.normal);
    setOdd(initial.odd);
  }, [initial.normal, initial.odd]);
  const total = (Number(normal) || 0) + (Number(odd) || 0);
  const save = (e: React.FocusEvent<HTMLInputElement>) => {
    // Moving between the Normal and Odd boxes isn't a save — leaving the pair is.
    if (e.relatedTarget === normalRef.current || e.relatedTarget === oddRef.current) return;
    if ((Number(normal) || 0) === split.normal && (Number(odd) || 0) === split.odd && (otHours != null || (normal === '' && odd === ''))) return;
    onSave({ otNormalHours: normal, otOddHours: odd });
  };
  if (!editable) {
    return (
      <>
        <td>{split.normal || '—'}</td>
        <td>{split.odd || '—'}</td>
        <td>{otHours ?? 0}</td>
      </>
    );
  }
  const input = (ref: React.RefObject<HTMLInputElement>, value: string, set: (v: string) => void, title: string) => (
    <input ref={ref} type="number" min={0} step={0.5} value={value} onChange={(e) => set(e.target.value)} onBlur={save} title={title} style={{ width: 65 }} />
  );
  return (
    <>
      <td>{input(normalRef, normal, setNormal, 'Normal OT hours worked today')}</td>
      <td>{input(oddRef, odd, setOdd, 'Odd OT hours worked today')}</td>
      <td style={{ fontWeight: 600 }}>{Math.round(total * 100) / 100}</td>
    </>
  );
}
