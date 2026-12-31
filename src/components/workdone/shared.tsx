'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { money, qty } from '@/components/store/shared';
import { factorLabel, lineQty, percentOver, rateAnalysis, type Direct, type EntryRow, type MeasureLine, type RaInput } from '@/lib/workDoneTypes';

/** Sends a change. Returns the problem to show, or '' when it is saved. */
export async function send(url: string, method: 'POST' | 'PATCH' | 'DELETE', body?: object): Promise<string> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  if (res?.ok) {
    window.dispatchEvent(new Event('work-done-changed'));
    return '';
  }
  return (await res?.json().catch(() => ({})))?.error || 'Could not save. Check the internet and try again.';
}

export function Downloads({ params, label }: { params: Record<string, string>; label?: string }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  async function get(format: 'xlsx' | 'pdf') {
    setBusy(format);
    setError('');
    try {
      const res = await fetch(`/api/work-done/export?${new URLSearchParams({ ...params, format })}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Download failed.');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || `work-done.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy('');
  }
  return (
    <span className="wd-actions">
      {label && <span className="meta">{label}</span>}
      {(['xlsx', 'pdf'] as const).map((f) => (
        <button key={f} type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => get(f)}>
          <Download size={15} /> {busy === f ? 'Preparing…' : f === 'pdf' ? 'PDF' : 'Excel'}
        </button>
      ))}
      {error && <span className="wd-bad">{error}</span>}
    </span>
  );
}

export function Difference({ actual, standard }: { actual: number; standard: number | null | undefined }) {
  const p = standard ? percentOver(actual, standard) : null;
  if (p == null) return <span className="meta">No standard rate</span>;
  if (p === 0) return <strong className="wd-good">Same as standard</strong>;
  return <strong className={p > 0 ? 'wd-bad' : 'wd-good'}>{Math.abs(p)}% {p > 0 ? 'over' : 'under'}</strong>;
}

/** The standard cost of one unit beside what it really cost, by labour, materials and machinery. */
export function CompareTable({ item, unit, actual, actualLabel }: { item: RaInput; unit: string; actual: Direct | null; actualLabel: string }) {
  const standard = rateAnalysis(item)?.direct ?? null;
  const row = (label: string, d: Direct | null) => (
    <tr>
      <th scope="row">{label}</th>
      <td>{money(d?.labour)}</td>
      <td>{money(d?.material)}</td>
      <td>{money(d?.machinery)}</td>
      <td><strong>{money(d?.total)}</strong></td>
    </tr>
  );
  return (
    <div className="table-scroll">
      <table className="plan-table wd-compare">
        <thead>
          <tr>
            <th>Nu. per {unit}</th>
            <th>Labour</th>
            <th>Materials</th>
            <th>Machinery</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {row('Standard', standard)}
          {row(actualLabel, actual)}
          {actual && standard && (
            <tr>
              <th scope="row">Difference</th>
              {(['labour', 'material', 'machinery', 'total'] as const).map((k) => (
                <td key={k}>{standard[k] || actual[k] ? standard[k] ? <Difference actual={actual[k]} standard={standard[k]} /> : <span className="wd-bad">Not in standard</span> : '—'}</td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** One day's cost per unit, in the shape CompareTable takes. */
export const perUnit = (e: EntryRow): Direct | null =>
  e.actual && { labour: e.actual.labour / e.quantity, material: e.actual.material / e.quantity, machinery: e.actual.machinery / e.quantity, total: e.actual.perUnit };

export function MeasureTable({ lines, unit }: { lines: MeasureLine[]; unit: string }) {
  const factor = lines.some((l) => l.factor != null);
  return (
    <div className="table-scroll">
      <table className="plan-table wd-measures">
        <thead>
          <tr>
            <th>Description</th>
            <th>Nos</th>
            <th>L</th>
            <th>B</th>
            <th>H</th>
            {factor && <th>{factorLabel(unit)}</th>}
            <th>Qty ({unit})</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, k) => (
            <tr key={k} className={l.deduct ? 'wd-bad' : undefined}>
              <td>{l.deduct ? `Deduct ${l.description}` : l.description}</td>
              {[l.nos, l.length, l.breadth, l.height].map((v, j) => <td key={j}>{v ?? ''}</td>)}
              {factor && <td>{l.factor ?? ''}</td>}
              <td>{qty(lineQty(l, unit))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

