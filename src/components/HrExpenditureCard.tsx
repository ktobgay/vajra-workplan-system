'use client';

import { Fragment, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import PdfButtons from '@/components/PdfButtons';
import { HR_RULE, type HrTrace } from '@/lib/hrExpenditure';

const nu = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const people = (n: number) => `${n} worker${n === 1 ? '' : 's'}`;
const ot = (h: number, rate: number) => (h > 0 ? `${h} h × ${nu(rate)}` : '—');
const right = { textAlign: 'right' as const };

/** HR Expenditure (Section A): open an area to see its workers and how the amount adds up, by head. VCSC-2 only. */
export default function HrExpenditureCard({ distId }: { distId: string }) {
  const [trace, setTrace] = useState<HrTrace | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Set<number>>(new Set());

  useEffect(() => {
    let live = true;
    fetch(`/api/work-distributions/${distId}/hr-expenditure`)
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!live) return;
        if (r.ok && d) setTrace(d);
        else setError(d?.error || 'Could not load HR Expenditure.');
      })
      .catch(() => live && setError('Could not load HR Expenditure.'));
    return () => {
      live = false;
    };
  }, [distId]);

  const toggle = (i: number) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(i)) n.add(i);
      return n;
    });
  const allOpen = !!trace && trace.areas.length > 0 && open.size === trace.areas.length;

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <div>
          <h3 style={{ margin: 0 }}>HR Expenditure</h3>
          <div className="meta">Open an area to see who worked there and how the amount adds up, by head.</div>
        </div>
        {trace && trace.areas.length > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setOpen(allOpen ? new Set() : new Set(trace.areas.map((_, i) => i)))}>
              {allOpen ? 'Close all' : 'Open all'}
            </button>
            <PdfButtons href={`/api/work-distributions/${distId}/hr-expenditure?format=pdf`} label="Export workers by head" title="HR Expenditure: workers and amount by head" />
          </div>
        )}
      </div>

      {error && <p style={{ color: '#b03434' }}>{error}</p>}
      {!trace && !error && <p className="meta">Loading…</p>}
      {trace && trace.areas.length === 0 && <p style={{ color: 'var(--text-muted)' }}>No workers on this day.</p>}
      {trace && trace.areas.length > 0 && (
        <>
          <div className="table-scroll">
            {/* Wraps to the card so Amount stays in view; scrolls sideways only on small screens. */}
            <table className="plan-table" style={{ width: '100%', minWidth: 860 }}>
              <thead>
                <tr>
                  <th>Sl. No.</th>
                  <th>Area of Workplace</th>
                  <th>Heads</th>
                  <th style={right}>Workers</th>
                  <th style={right}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {trace.areas.map((a, i) => {
                  const isOpen = open.has(i);
                  return (
                    <Fragment key={i}>
                      <tr>
                        <td>{i + 1}</td>
                        <td>
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            onClick={() => toggle(i)}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 28, padding: 0, border: 0, background: 'none', font: 'inherit', fontWeight: 650, color: 'var(--color-primary-green)', cursor: 'pointer', textAlign: 'left' }}
                          >
                            {isOpen ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                            {a.site || 'No area given'}
                          </button>
                        </td>
                        <td>
                          {a.units.map((u) => (
                            <div key={u.id}>
                              {u.heads.join(', ') || 'No head set'} <span className="meta">({u.unit})</span>
                            </div>
                          ))}
                        </td>
                        <td style={right}>{a.count}</td>
                        <td style={right}>{nu(a.amount)}</td>
                      </tr>
                      {isOpen && (
                        <tr>
                          <td colSpan={5} style={{ background: 'var(--bg-subtle)' }}>
                            {a.units.length === 0 && <span className="meta">No workers in this area.</span>}
                            {a.units.map((u) => (
                              <div key={u.id} style={{ marginBottom: 14 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 6 }}>
                                  <strong>
                                    {u.heads.join(', ') || 'No head set'} <span className="meta">{u.unit}</span>
                                  </strong>
                                  <strong>
                                    {people(u.count)} · Nu. {nu(u.amount)}
                                  </strong>
                                </div>
                                {u.workers.length > 0 && (
                                  <table className="plan-table" style={{ width: '100%' }}>
                                    <thead>
                                      <tr>
                                        <th>Worker</th>
                                        <th>Work</th>
                                        <th style={right}>Daily wage</th>
                                        <th style={right}>Hours</th>
                                        <th style={right}>Day pay</th>
                                        <th style={right}>Normal OT</th>
                                        <th style={right}>Odd OT</th>
                                        <th style={right}>Amount</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {u.workers.map((w, k) => (
                                        <tr key={k}>
                                          <td>
                                            {w.name}
                                            <div className="meta">{[w.designation, w.note].filter(Boolean).join(' · ')}</div>
                                          </td>
                                          <td>{w.work || '—'}</td>
                                          <td style={right}>{w.wage == null ? 'Not set' : nu(w.wage)}</td>
                                          <td style={right}>{w.hours}</td>
                                          <td style={right}>{nu(w.dayPay)}</td>
                                          <td style={right}>{ot(w.otNormal, w.otNormalRate)}</td>
                                          <td style={right}>{ot(w.otOdd, w.otOddRate)}</td>
                                          <td style={{ ...right, fontWeight: 700 }}>{nu(w.amount)}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                )}
                                {u.hidden > 0 && (
                                  <div className="meta" style={{ marginTop: 6 }}>
                                    {people(u.hidden)} not listed: only this head, Admin and Director see their names and wages.
                                  </div>
                                )}
                              </div>
                            ))}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                <tr style={{ fontWeight: 700, background: 'var(--bg-subtle)' }}>
                  <td colSpan={3}>Total (A)</td>
                  <td style={right}>{trace.count}</td>
                  <td style={right}>{nu(trace.total)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="meta" style={{ marginTop: 10 }}>{HR_RULE}</div>
          {trace.missingWage.length > 0 && (
            <div style={{ color: '#b03434', fontSize: 12.5, marginTop: 6 }}>
              Daily wage not set for: {trace.missingWage.join(', ')}. Counted as 0. Set it in Master Data.
            </div>
          )}
        </>
      )}
    </div>
  );
}
