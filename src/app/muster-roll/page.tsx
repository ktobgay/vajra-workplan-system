'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, FileSignature, RotateCcw, Undo2 } from 'lucide-react';
import { MonthField } from '@/components/DateField';
import { toLocalISODate } from '@/lib/format';

type Status = 'DRAFT' | 'PREPARED' | 'VERIFIED' | 'APPROVED';
type Access = { canView: boolean; canEdit: boolean; canPrepare: boolean; canVerify: boolean; canApprove: boolean };
type Totals = { amount: number; hc: number; advance: number; rental: number; net: number; fine: number; people: number };
type Row = {
  key: string;
  name: string;
  accountNumber: string | null;
  cidNumber: string | null;
  tpn: string | null;
  designation: string;
  regular: number;
  overtime: number;
  total: number;
  rate: number | null;
  lpCount: number;
  absentCount: number;
  fineDays: number;
  fine: number;
  amount: number;
  advance: number;
  rental: number;
  hc: number;
  net: number;
  remarks: string;
};
type Signer = { id: string; name: string; designation: string | null; hasSignature: boolean; at: string } | null;
type Roll = {
  month: string;
  category: string;
  status: Status;
  rows: Row[];
  totals: Totals;
  prepared: Signer;
  verified: Signer;
  approved: Signer;
  returnNote: string | null;
  access: Access;
};
type Summary = { key: string; title: string; status: Status; totals: Totals };

const STATUS_LABEL: Record<Status, string> = { DRAFT: 'Draft', PREPARED: 'Prepared', VERIFIED: 'Verified', APPROVED: 'Approved' };
const nu = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const d2 = (n: number) => (Math.round(n * 100) / 100).toString();

/**
 * Monthly Muster Roll per category. HR & Admin head fills Advance / Rental /
 * Remarks (and bank account / CID / TPN) and signs Prepared by; the Project
 * Engineer head signs Verified by; the Director approves for payment.
 */
export default function MusterRollPage() {
  const [month, setMonth] = useState(() => toLocalISODate(new Date()).slice(0, 7));
  const [category, setCategory] = useState('MSW');
  const [summary, setSummary] = useState<Summary[] | null>(null);
  const [roll, setRoll] = useState<Roll | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');

  const loadSummary = useCallback(async () => {
    const res = await fetch(`/api/muster-rolls?month=${month}`);
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(d.error || 'Could not load Muster Rolls.');
      return;
    }
    setSummary(d.categories);
  }, [month]);

  const loadRoll = useCallback(async () => {
    setRoll(null);
    const res = await fetch(`/api/muster-rolls/${month}/${category}`);
    const d = await res.json().catch(() => ({}));
    if (res.ok) setRoll(d);
    else setError(d.error || 'Could not load this Muster Roll.');
  }, [month, category]);

  useEffect(() => {
    setError('');
    loadSummary();
  }, [loadSummary]);
  useEffect(() => {
    loadRoll();
  }, [loadRoll]);

  async function patch(body: Record<string, unknown>) {
    setError('');
    const res = await fetch(`/api/muster-rolls/${month}/${category}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(d.error || 'Could not save.');
      return;
    }
    setRoll(d);
    loadSummary();
  }

  async function sign(action: string, confirmText?: string, askNote = false) {
    let note: string | null = null;
    if (askNote) {
      note = window.prompt('What needs changing? (shown to HR & Admin)') ;
      if (note === null) return;
    } else if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setError('');
    const res = await fetch(`/api/muster-rolls/${month}/${category}/sign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, note }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(d.error || 'Could not sign.');
      return;
    }
    setRoll(d);
    loadSummary();
  }

  const editable = !!roll && roll.status === 'DRAFT' && roll.access.canEdit;
  const q = search.trim().toLowerCase();
  const rows = roll ? roll.rows.filter((r) => !q || r.name.toLowerCase().includes(q) || r.designation.toLowerCase().includes(q)) : [];

  return (
    <div className="mr-page">
      <div className="top-actions">
        <div>
          <h1 style={{ margin: 0 }}>Muster Roll</h1>
          <div className="meta">Regular wage &amp; OT from day-end entries · LP / Absent fines from Daily Attendance · HC 1%</div>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <MonthField value={month} onChange={(v) => v && setMonth(v)} />
          <a className="btn btn-secondary" href={`/api/muster-rolls/${month}/${category}/export`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Download size={16} /> Excel
          </a>
        </div>
      </div>

      {error && (
        <div className="card" style={{ borderColor: '#b03434', color: '#b03434' }}>
          {error}
        </div>
      )}

      <div className="mr-cats">
        {(summary ?? []).map((c) => (
          <button key={c.key} type="button" className={`mr-cat${c.key === category ? ' active' : ''}`} onClick={() => setCategory(c.key)}>
            <span className="mr-cat-top">
              <span className="mr-cat-title">{c.title}</span>
              <span className={`mr-status mr-${c.status}`}>{STATUS_LABEL[c.status]}</span>
            </span>
            <span className="mr-cat-net">Nu. {nu(c.totals.net)}</span>
            <span className="mr-cat-meta">{c.totals.people} people</span>
          </button>
        ))}
        {!summary && !error && <p className="meta">Loading…</p>}
      </div>

      {roll && (
        <>
          {roll.returnNote && roll.status === 'DRAFT' && (
            <div className="mr-note">
              <RotateCcw size={16} /> Sent back — {roll.returnNote}
            </div>
          )}
          {roll.status !== 'DRAFT' && (
            <div className="mr-note mr-note-locked">
              <FileSignature size={16} /> Signed — figures are frozen as they were when prepared.
              {roll.access.canPrepare && roll.status !== 'APPROVED' && ' Withdraw it to make changes.'}
            </div>
          )}

          <div className="card" style={{ padding: 0 }}>
            <div className="mr-table-head">
              <strong>
                {summary?.find((s) => s.key === category)?.title} — {roll.rows.length} people
              </strong>
              <input type="text" placeholder="Search name or category…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 220 }} />
            </div>
            <div className="table-scroll">
              <table className="plan-table mr-table">
                <thead>
                  <tr>
                    <th>Sl.#</th>
                    <th>Name</th>
                    <th>Account #</th>
                    <th>CID Number</th>
                    <th>TPN</th>
                    <th>Category</th>
                    <th className="num">Regular Wage</th>
                    <th className="num">Over time</th>
                    <th className="num">Total</th>
                    <th className="num">Rate (Nu.)</th>
                    <th className="num">LP &amp; Absent Fine</th>
                    <th className="num">Amount (Nu.)</th>
                    <th className="num">Advance</th>
                    <th className="num">Rental Charges</th>
                    <th className="num">HC (1%)</th>
                    <th className="num">Net Amount (Nu.)</th>
                    <th>Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.key}>
                      <td>{i + 1}</td>
                      <td className="mr-name">{r.name}</td>
                      <td>
                        <Cell editable={editable} value={r.accountNumber ?? ''} onSave={(v) => patch({ key: r.key, accountNumber: v })} width={110} />
                      </td>
                      <td>
                        <Cell editable={editable} value={r.cidNumber ?? ''} onSave={(v) => patch({ key: r.key, cidNumber: v })} width={115} />
                      </td>
                      <td>
                        <Cell editable={editable} value={r.tpn ?? ''} onSave={(v) => patch({ key: r.key, tpn: v })} width={90} />
                      </td>
                      <td>{r.designation}</td>
                      <td className="num">{d2(r.regular)}</td>
                      <td className="num">{d2(r.overtime)}</td>
                      <td className="num">{d2(r.total)}</td>
                      <td className="num">{r.rate == null ? <span className="mr-warn" title="No daily wage in Master Data">—</span> : nu(r.rate)}</td>
                      <td className="num">
                        {r.fine ? (
                          <span title={`${r.lpCount} LP (first 2 free) and ${r.absentCount} absent → ${r.fineDays} day(s)`}>
                            {nu(r.fine)}
                            <span className="mr-sub">
                              {r.lpCount} LP · {r.absentCount} A
                            </span>
                          </span>
                        ) : r.lpCount ? (
                          <span className="mr-sub" title="The first 2 LP in a month are not fined">
                            {r.lpCount} LP
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="num">{nu(r.amount)}</td>
                      <td className="num">
                        <Cell editable={editable} numeric value={r.advance ? String(r.advance) : ''} onSave={(v) => patch({ key: r.key, advance: v })} width={90} />
                      </td>
                      <td className="num">
                        <Cell editable={editable} numeric value={r.rental ? String(r.rental) : ''} onSave={(v) => patch({ key: r.key, rental: v })} width={90} />
                      </td>
                      <td className="num">{nu(r.hc)}</td>
                      <td className="num mr-net">{nu(r.net)}</td>
                      <td>
                        <Cell editable={editable} value={r.remarks} onSave={(v) => patch({ key: r.key, remarks: v })} width={180} />
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={17} className="meta" style={{ textAlign: 'center', padding: 20 }}>
                        {roll.rows.length ? 'No match.' : 'No one in this category.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="mr-totals">
              <div>
                <span>Grand Total</span>
                <strong>{nu(roll.totals.amount)}</strong>
              </div>
              <div>
                <span>HC Deducted (1%)</span>
                <strong>{nu(roll.totals.hc)}</strong>
              </div>
              <div>
                <span>Advance</span>
                <strong>{nu(roll.totals.advance)}</strong>
              </div>
              <div>
                <span>Rental Charges</span>
                <strong>{nu(roll.totals.rental)}</strong>
              </div>
              <div className="mr-totals-net">
                <span>Net Payable</span>
                <strong>Nu. {nu(roll.totals.net)}</strong>
              </div>
            </div>
          </div>

          <div className="mr-signs">
            <SignBox
              title="Prepared by"
              role="HR & Admin Head"
              signer={roll.prepared}
              action={
                roll.status === 'DRAFT' && roll.access.canPrepare ? (
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => sign('prepare', 'Sign this Muster Roll as Prepared by? The figures will be frozen.')}>
                    <FileSignature size={16} /> Sign as Prepared by
                  </button>
                ) : (roll.status === 'PREPARED' || roll.status === 'VERIFIED') && roll.access.canPrepare ? (
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => sign('withdraw', 'Withdraw this Muster Roll back to draft? All signatures will be cleared.')}>
                    <Undo2 size={16} /> Withdraw to edit
                  </button>
                ) : null
              }
            />
            <SignBox
              title="Verified by"
              role="Project Engineer (Project Execution)"
              signer={roll.verified}
              action={
                roll.status === 'PREPARED' && roll.access.canVerify ? (
                  <>
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => sign('verify', 'Sign this Muster Roll as Verified by?')}>
                      <FileSignature size={16} /> Sign as Verified by
                    </button>
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => sign('return', undefined, true)}>
                      <RotateCcw size={16} /> Send back
                    </button>
                  </>
                ) : null
              }
            />
            <SignBox
              title="Approved for payment by"
              role="Director"
              signer={roll.approved}
              action={
                roll.status === 'VERIFIED' && roll.access.canApprove ? (
                  <>
                    <button type="button" className="btn btn-gold" disabled={busy} onClick={() => sign('approve', 'Approve this Muster Roll for payment?')}>
                      <CheckCircle2 size={16} /> Approve for payment
                    </button>
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => sign('return', undefined, true)}>
                      <RotateCcw size={16} /> Send back
                    </button>
                  </>
                ) : roll.status === 'APPROVED' && roll.access.canApprove ? (
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => sign('reopen', 'Reopen this approved Muster Roll? All signatures will be cleared.')}>
                    <Undo2 size={16} /> Reopen
                  </button>
                ) : null
              }
            />
          </div>
          <p className="meta" style={{ marginTop: 10 }}>
            Rules: 8 regular hours = 1 day (Technicians and Drivers/Operators get every day of the month) · OT: first 5 hours = 1 day, every 2 hours after that = 1 day (own OT rates where set) · the first 2 LP in a month are free,
            each LP after that and each Absent deducts one day&apos;s wage · HC = 1% of Amount. Upload your signature under Account to have it appear when you sign.
          </p>
        </>
      )}
    </div>
  );
}

function SignBox({ title, role, signer, action }: { title: string; role: string; signer: Signer; action: React.ReactNode }) {
  return (
    <div className={`card mr-sign${signer ? ' signed' : ''}`}>
      <div className="mr-sign-title">{title}</div>
      <div className="mr-sign-area">
        {signer ? (
          signer.hasSignature ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/signatures/${signer.id}`} alt={`${signer.name}'s signature`} />
          ) : (
            <span className="meta">(signed electronically)</span>
          )
        ) : (
          <span className="meta">Not signed yet</span>
        )}
      </div>
      <div className="mr-sign-name">{signer?.name ?? '—'}</div>
      <div className="meta">
        {signer?.designation || role}
        {signer && ` · ${new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(signer.at))}`}
      </div>
      {action && <div className="mr-sign-actions">{action}</div>}
    </div>
  );
}

/** Read-only text, or an input that saves when you leave it / press Enter. */
function Cell({ value, editable, onSave, width, numeric }: { value: string; editable: boolean; onSave: (v: string) => void; width: number; numeric?: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  if (!editable) return <>{numeric ? (value ? nu(Number(value)) : '—') : value || <span className="meta">—</span>}</>;
  return (
    <input
      className="mr-input"
      style={{ width, textAlign: numeric ? 'right' : 'left' }}
      type={numeric ? 'number' : 'text'}
      min={numeric ? 0 : undefined}
      step={numeric ? '0.01' : undefined}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text.trim() !== value.trim() && onSave(text.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setText(value);
      }}
    />
  );
}
