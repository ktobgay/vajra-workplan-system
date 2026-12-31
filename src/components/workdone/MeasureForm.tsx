'use client';

import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { Combobox } from '@/components/Combobox';
import { DeleteButton, money, qty } from '@/components/store/shared';
import { boqRate, factorLabel, lineProblem, lineQty, measureHint, r2, totalQty, type BoqRow, type EntryRow, type MeasureLine } from '@/lib/workDoneTypes';
import { send } from './shared';

type Draft = { description: string; deduct: boolean; nos: string; length: string; breadth: string; height: string; factor: string };
const FIGURES = ['nos', 'length', 'breadth', 'height', 'factor'] as const;
const EMPTY: Draft = { description: '', deduct: false, nos: '', length: '', breadth: '', height: '', factor: '' };
const toLine = (d: Draft): MeasureLine => {
  const n = (v: string) => (v.trim() === '' ? null : Number(v));
  return { description: d.description, deduct: d.deduct, nos: n(d.nos), length: n(d.length), breadth: n(d.breadth), height: n(d.height), factor: n(d.factor) };
};
const toDraft = (l: MeasureLine): Draft => ({ description: l.description, deduct: l.deduct, ...(Object.fromEntries(FIGURES.map((k) => [k, l[k] == null ? '' : String(l[k])])) as Record<(typeof FIGURES)[number], string>) });

export function boqLabel(i: Pick<BoqRow, 'itemNo' | 'description' | 'unit'>) {
  return `${i.itemNo ? `${i.itemNo} · ` : ''}${i.description} (${i.unit})`;
}

/** The detailed measurement of one BOQ item for one work item on one day. */
export default function MeasureForm({
  groupId,
  work,
  boq,
  projects,
  projectId,
  done,
  entry,
  onSaved,
  onCancel,
}: {
  groupId: string;
  work: string;
  boq: BoqRow[];
  projects: { id: string; name: string }[];
  /** The site's own project: its BOQ comes first. */
  projectId: string | null;
  done: Record<string, number>;
  entry?: EntryRow;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [boqItemId, setBoqItemId] = useState(entry?.boqItemId ?? '');
  const [lines, setLines] = useState<Draft[]>(entry ? entry.lines.map(toDraft) : [EMPTY]);
  const [machineryCost, setMachineryCost] = useState(entry?.machineryCost?.toString() ?? '');
  const [remarks, setRemarks] = useState(entry?.remarks ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const sections = useMemo(
    () =>
      [...projects]
        .sort((a, b) => Number(b.id === projectId) - Number(a.id === projectId))
        .map((p) => ({ label: p.name, options: boq.filter((b) => b.projectId === p.id) }))
        .filter((s) => s.options.length > 0),
    [boq, projects, projectId]
  );
  const item = boq.find((b) => b.id === boqItemId);
  const unit = item?.unit ?? '';
  const total = item ? totalQty(lines.map(toLine), unit) : 0;
  const before = item ? (done[item.id] ?? 0) - (entry?.boqItemId === item.id ? entry.quantity : 0) : 0;
  const upTo = before + total;
  const rate = item ? boqRate(item) : null;
  const showFactor = !!item && item.unit !== 'nos';
  const set = (k: number, change: Partial<Draft>) => setLines((l) => l.map((x, i) => (i === k ? { ...x, ...change } : x)));

  async function save() {
    setError('');
    if (!item) return setError('Pick the BOQ item.');
    for (const [k, l] of lines.entries()) {
      const problem = lineProblem(toLine(l), unit);
      if (problem) return setError(`Line ${k + 1}: ${problem}`);
    }
    setBusy(true);
    const problem = await send(entry ? `/api/work-done/entries/${entry.id}` : '/api/work-done/entries', entry ? 'PATCH' : 'POST', { groupId, work, boqItemId, lines: lines.map(toLine), machineryCost, remarks });
    setBusy(false);
    if (problem) return setError(problem);
    onSaved();
  }

  const FIELD: Record<(typeof FIGURES)[number], string> = { nos: 'Nos', length: 'L', breadth: 'B', height: 'H', factor: factorLabel(unit) };
  const figures = FIGURES.filter((k) => (unit === 'nos' ? k === 'nos' : k !== 'factor' || showFactor));

  return (
    <div className="wd-form">
      <div className="field">
        <label>BOQ item</label>
        <Combobox sections={sections} value={boqItemId} onSelect={setBoqItemId} getLabel={boqLabel} getSearchText={(o) => `${boqLabel(o)} ${o.heading}`} placeholder="Search the BOQ…" emptyText="Not in the BOQ. The project side adds it in Master Data." />
      </div>

      {item && (
        <>
          <p className="meta">{measureHint(unit)} Leave what doesn’t apply blank.</p>
          {lines.map((l, k) => (
            <div key={k} className={`wd-line${l.deduct ? ' is-deduct' : ''}`}>
              <label className="wd-desc">
                Description
                <input value={l.description} placeholder={l.deduct ? 'e.g. door opening' : 'e.g. Ground floor slab'} onChange={(e) => set(k, { description: e.target.value })} />
              </label>
              {figures.map((f) => (
                <label key={f}>
                  {FIELD[f]}
                  <input type="number" inputMode="decimal" min={0} step="any" value={l[f]} onChange={(e) => set(k, { [f]: e.target.value })} />
                </label>
              ))}
              <div className="wd-line-end">
                <label className="wd-check">
                  <input type="checkbox" checked={l.deduct} onChange={(e) => set(k, { deduct: e.target.checked })} /> Deduct
                </label>
                <output aria-label={`Line ${k + 1} quantity`}>{lineProblem(toLine({ ...l, description: 'x' }), unit) ? '—' : qty(lineQty(toLine(l), unit), unit)}</output>
                {lines.length > 1 && <DeleteButton title={`Remove line ${k + 1}`} onClick={() => setLines((x) => x.filter((_, i) => i !== k))} />}
              </div>
            </div>
          ))}
          <button type="button" className="btn btn-secondary" onClick={() => setLines((l) => [...l, EMPTY])}>
            <Plus size={15} /> Add line
          </button>
          {(unit === 'm²' || unit === 'm³') && lines.some((l) => l.deduct) && (
            <p className="meta">IS 1200: plaster, don’t deduct openings up to 0.5 m² each. Brickwork, don’t deduct openings up to 1 m² each.</p>
          )}

          <div className="form-grid">
            <label>
              Machinery cost for this work (Nu.)
              <input type="number" inputMode="decimal" min={0} step="any" value={machineryCost} placeholder="Leave blank if none" onChange={(e) => setMachineryCost(e.target.value)} />
            </label>
            <label className="span-2">
              Remarks
              <input value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </label>
          </div>

          <div className="wd-sum" aria-live="polite">
            <span>Today <strong>{qty(total, unit)}</strong></span>
            <span>Up to date <strong>{qty(upTo, unit)}</strong> of {qty(item.quantity, unit)}</span>
            <span>Amount <strong>{rate == null ? 'no rate yet' : `Nu. ${money(r2(total * rate))}`}</strong></span>
          </div>
          {upTo > item.quantity + 1e-9 && <p className="wd-bad">This goes {qty(upTo - item.quantity, unit)} over the BOQ quantity. You can still save it.</p>}
        </>
      )}

      {error && <p className="wd-bad" role="alert">{error}</p>}
      <div className="wd-actions">
        <button type="button" className="btn btn-primary" disabled={busy || !item} onClick={save}>
          {busy ? 'Saving…' : 'Save measurement'}
        </button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
