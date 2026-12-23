'use client';

import { useState } from 'react';
import { FIELD_LABEL, type SyncChange, type SyncMatch, type SyncReport } from '@/lib/employeeSheet';

const changeKey = (m: SyncMatch, c: SyncChange) => `${m.person.kind}:${m.person.id}:${c.field}`;
type Row = { m: SyncMatch; changes: SyncChange[] };

/** Master Data → Employee Sheet: check the HR sheet, tick what to take, save. */
export default function EmployeeSheetSync() {
  const [report, setReport] = useState<SyncReport | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'' | 'check' | 'save'>('');
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  async function check() {
    setBusy('check');
    setError('');
    try {
      const res = await fetch('/api/employee-sync');
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error || 'Could not read the employee sheet.');
        return;
      }
      const r = d as SyncReport;
      setReport(r);
      // Only the safe ones start ticked: same CID, blank here, nothing odd about the value.
      const safe = r.matches.filter((m) => m.by === 'cid').flatMap((m) => m.changes.filter((c) => !c.from && !c.warning).map((c) => changeKey(m, c)));
      setTicked(new Set(safe));
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setBusy('');
    }
  }

  async function save() {
    if (!report) return;
    setBusy('save');
    setError('');
    setDone('');
    try {
      const changes = report.matches.flatMap((m) =>
        m.changes.filter((c) => ticked.has(changeKey(m, c))).map((c) => ({ kind: m.person.kind, id: m.person.id, field: c.field, from: c.from, to: c.to }))
      );
      // Details in one go; photos a few at a time (each is a trip to Google Drive),
      // so a long list never runs into a server time limit.
      const details = changes.filter((c) => c.field !== 'photo');
      const photos = changes.filter((c) => c.field === 'photo');
      const batches = [...(details.length ? [details] : [])];
      for (let i = 0; i < photos.length; i += 3) batches.push(photos.slice(i, i + 3));
      let saved = 0;
      let skipped = 0;
      let photosDone = 0;
      const photoErrors: string[] = [];
      for (const batch of batches) {
        if (batch[0].field === 'photo') setProgress(`Bringing in photos… ${photosDone} of ${photos.length}`);
        const res = await fetch('/api/employee-sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ changes: batch }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (batch[0].field !== 'photo') {
            setError(d.error || 'Could not save.');
            return;
          }
          photoErrors.push(`${batch.length} photo(s): ${d.error || `the server answered ${res.status}`}`);
        } else {
          saved += d.saved ?? 0;
          skipped += d.skipped ?? 0;
          photoErrors.push(...(d.photoErrors ?? []));
        }
        if (batch[0].field === 'photo') photosDone += batch.length;
      }
      setDone(`Saved ${saved} change(s).${skipped ? ` ${skipped} skipped because they were edited here meanwhile.` : ''}`);
      await check();
      if (photoErrors.length) setError(`Some photos couldn’t be brought in. ${photoErrors.join(' · ')}`);
    } catch {
      setError('Could not reach the server. Press “Check again” to see what was saved.');
    } finally {
      setProgress('');
      setBusy('');
    }
  }

  const toggle = (keys: string[], on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      keys.forEach((k) => (on ? next.add(k) : next.delete(k)));
      return next;
    });

  // Photos of people matched by CID or the exact same name; not near-matches,
  // and not ones that would replace a photo added here.
  const photoKeys = (report?.matches ?? [])
    .filter((m) => m.by !== 'similar')
    .flatMap((m) => m.changes.filter((c) => c.field === 'photo' && !c.from).map((c) => changeKey(m, c)));

  const rows = (by: SyncMatch['by'], want: (c: SyncChange) => boolean = () => true): Row[] =>
    (report?.matches ?? [])
      .filter((m) => m.by === by)
      .map((m) => ({ m, changes: m.changes.filter(want) }))
      .filter((r) => r.changes.length > 0);

  const section = (title: string, help: string, list: Row[]) => {
    if (list.length === 0) return null;
    const keys = list.flatMap((r) => r.changes.map((c) => changeKey(r.m, c)));
    const all = keys.every((k) => ticked.has(k));
    return (
      <div className="card" style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
          <div>
            <h3 style={{ margin: 0 }}>{title} ({list.length})</h3>
            <div className="meta">{help}</div>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => toggle(keys, !all)}>{all ? 'Untick all' : 'Tick all'}</button>
        </div>
        <div className="table-scroll" style={{ maxHeight: 460, overflowY: 'auto' }}>
          <table className="plan-table">
            <thead>
              <tr><th>In the system</th><th>In the sheet</th><th>Changes</th></tr>
            </thead>
            <tbody>
              {list.map(({ m, changes }) => (
                <tr key={`${m.person.kind}:${m.person.id}`}>
                  <td>
                    <b>{m.person.name}</b>
                    <div className="meta">{[m.person.eid, m.person.detail].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td>
                    {m.sheet.name}
                    <div className="meta">{[m.sheet.id, m.sheet.designation, m.sheet.type].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td>
                    {changes.map((c) => {
                      const k = changeKey(m, c);
                      return (
                        <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, padding: '2px 0' }}>
                          <input type="checkbox" checked={ticked.has(k)} onChange={(e) => toggle([k], e.target.checked)} style={{ width: 'auto' }} />
                          <span>
                            {c.field === 'photo' ? (
                              <>{FIELD_LABEL.photo}: <b>{c.from ? 'replace with the sheet’s photo' : 'add from the sheet'}</b></>
                            ) : (
                              <>{FIELD_LABEL[c.field]}: {c.from && <><s>{c.from}</s> → </>}<b>{c.to}</b></>
                            )}
                            {c.warning && <span style={{ color: '#b45309' }}> ({c.warning})</span>}
                          </span>
                        </label>
                      );
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const people = (title: string, help: string, list: SyncReport['onlyInSheet']) =>
    list.length > 0 && (
      <details className="card" style={{ marginBottom: 14 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{title} ({list.length})</summary>
        <div className="meta" style={{ margin: '6px 0' }}>{help}</div>
        <div className="table-scroll" style={{ maxHeight: 360, overflowY: 'auto' }}>
          <table className="plan-table">
            <thead>
              <tr><th>ID</th><th>Name</th><th>Designation</th><th>Note</th></tr>
            </thead>
            <tbody>
              {list.map((p, i) => (
                <tr key={i}>
                  <td className="meta">{p.id}</td>
                  <td><b>{p.name}</b></td>
                  <td>{p.detail || '—'}</td>
                  <td className="meta">{p.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    );

  return (
    <div>
      <div className="card" style={{ marginBottom: 14 }}>
        <h3 style={{ marginTop: 0 }}>Employee Sheet</h3>
        <p className="meta" style={{ marginTop: 0 }}>
          Brings in employee details and half photos from the HR Google Sheet. Nothing is saved until you tick it and press Save, and the sheet itself is never changed.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn ${report ? 'btn-secondary' : 'btn-primary'}`}
            disabled={!!busy}
            onClick={() => {
              setDone('');
              void check();
            }}
          >
            {busy === 'check' ? 'Reading the sheet…' : report ? 'Check again' : 'Sync from Employee Sheet'}
          </button>
          {report && photoKeys.length > 0 && (
            <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => toggle(photoKeys, !photoKeys.every((k) => ticked.has(k)))}>
              {photoKeys.every((k) => ticked.has(k)) ? 'Untick photos' : `Tick all photos (${photoKeys.length})`}
            </button>
          )}
          {report && (
            <button type="button" className="btn btn-primary" disabled={!!busy || ticked.size === 0} onClick={() => void save()}>
              {busy === 'save' ? progress || 'Saving…' : `Save ${ticked.size} ticked change(s)`}
            </button>
          )}
        </div>
        {error && <div style={{ color: '#b03434', marginTop: 10 }}>{error}</div>}
        {done && <div style={{ color: '#1b5e20', marginTop: 10, fontWeight: 600 }}>{done}</div>}
        {report && (
          <div className="meta" style={{ marginTop: 10 }}>
            {report.total} people in the sheet · {report.matched} found in the system
            {report.matches.length === 0 && ' · nothing to update'}
          </div>
        )}
      </div>

      {report && (
        <>
          {section('Blank in the system', 'Same CID on both sides. Already ticked, except values that look wrong.', rows('cid', (c) => !c.from))}
          {section('Different in the system', 'Tick only where the sheet is right.', rows('cid', (c) => !!c.from))}
          {section('Same name: is it the same person?', 'Matched by name, not CID. Check the designation before ticking.', rows('name'))}
          {section('Similar name: is it the same person?', 'The spelling is a little different. Check carefully before ticking.', rows('similar'))}
          {people('Problems in the sheet', 'These were left out. Correct them in the sheet, then check again.', report.sheetProblems)}
          {people('May have left', 'Active here, but Inactive in the sheet. Nothing has been changed.', report.maybeLeft)}
          {people('Inactive here, but Active in the sheet', 'Nothing has been changed.', report.inactiveHere)}
          {people('Only in the sheet', 'Add them in the system if needed. It also needs their trade and wage.', report.onlyInSheet)}
          {people('Only in the system', 'Active here, but not matched to anyone in the sheet.', report.onlyInSystem)}
        </>
      )}
    </div>
  );
}
