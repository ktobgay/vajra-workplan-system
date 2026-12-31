'use client';

import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { DeleteButton, ErrorCard, money, qty } from '@/components/store/shared';
import { boqRate, normalUnit, r2, RA_KINDS, rateAnalysis, UNITS, type BoqRow, type RaKind } from '@/lib/workDoneTypes';
import { ProjectPicker, useProjectRecord } from './ProjectPicker';
import { Downloads, send } from './shared';

type New = { heading: string; itemNo: string; description: string; unit: string; quantity: string; rate: string };
const EMPTY: New = { heading: '', itemNo: '', description: '', unit: 'm³', quantity: '', rate: '' };

const num = (s: string) => s.replace(/[,\s]/g, '').replace(/^Nu\.?/i, '');
/**
 * Rows copied from Excel: item no., description, unit, qty and (optional) rate.
 * A row with text but no unit or qty is a heading for the rows under it.
 */
function readPaste(text: string): { items: New[]; problems: string[] } {
  const items: New[] = [];
  const problems: string[] = [];
  let heading = '';
  text.split(/\r?\n/).forEach((line, k) => {
    if (!line.trim()) return;
    const [itemNo = '', description = '', unit = '', quantity = '', rate = ''] = line.split('\t').map((c) => c.trim());
    if (/^(description|particulars)/i.test(description)) return; // the title row
    if (!unit && !quantity) {
      heading = [description, itemNo].find((t) => t) ?? '';
      return;
    }
    if (!description || !unit || quantity === '' || !Number.isFinite(Number(num(quantity))) || (rate && !Number.isFinite(Number(num(rate))))) return problems.push(`Row ${k + 1}: “${line.trim().replace(/\t/g, ' | ').slice(0, 70)}”`);
    items.push({ heading, itemNo, description, unit, quantity: num(quantity), rate: num(rate) });
  });
  return { items, problems };
}

/** Master Data → BOQ & Rates (VCSC-2): each project's Bill of Quantities, with a Rate Analysis for each item. */
export default function BoqSetup() {
  const { projects, projectId, pick, record, load, error, setError } = useProjectRecord();
  const [form, setForm] = useState<New>(EMPTY);
  const [paste, setPaste] = useState<string | null>(null);
  const [open, setOpen] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const pasted = useMemo(() => readPaste(paste ?? ''), [paste]);
  async function run(change: () => Promise<string>) {
    setBusy(true);
    const problem = await change();
    await load();
    setError(problem);
    setVersion((v) => v + 1); // a refused figure goes back to what is saved
    setBusy(false);
    return !problem;
  }
  const add = (items: New[]) => run(() => send('/api/work-done/boq', 'POST', { projectId, items }));
  const save = (id: string, body: object) => run(() => send(`/api/work-done/boq/${id}`, 'PATCH', body));

  if (!projects) return error ? <ErrorCard msg={error} /> : <p>Loading…</p>;
  if (projects.length === 0) return <div className="card">Add the project in Projects &amp; Topics first. Its BOQ goes here.</div>;

  const set = (k: keyof New) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const items = record?.items ?? [];
  const q = search.trim().toLowerCase();
  const shown = items.filter((i) => !q || `${i.itemNo} ${i.description} ${i.heading}`.toLowerCase().includes(q));
  const headings = [...new Set(shown.map((i) => i.heading))];
  const total = items.filter((i) => i.active).reduce((n, i) => n + r2((boqRate(i) ?? 0) * i.quantity), 0);

  return (
    <div>
      <div className="card wd-bar">
        <ProjectPicker projects={projects} value={projectId} onPick={pick} />
        {items.length > 0 && <Downloads params={{ projectId, what: 'boq' }} label="BOQ" />}
        {items.some((i) => i.raLines.length > 0) && <Downloads params={{ projectId, what: 'ra' }} label="Rate Analysis" />}
      </div>
      <ErrorCard msg={error} />

      <form
        className="card"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await add([form])) setForm({ ...EMPTY, heading: form.heading, unit: form.unit });
        }}
      >
        <h3>Add a BOQ item</h3>
        <div className="form-grid">
          <label>Part of the BOQ<input value={form.heading} onChange={set('heading')} placeholder="e.g. Concrete works" list="boq-headings" /></label>
          <label>Item no.<input value={form.itemNo} onChange={set('itemNo')} placeholder="e.g. 2.01" /></label>
          <label className="span-2">Description<input required value={form.description} onChange={set('description')} placeholder="e.g. M20 concrete in slabs" /></label>
          <label>Unit<input required value={form.unit} onChange={set('unit')} list="boq-units" /></label>
          <label>BOQ qty<input required type="number" min={0} step="any" value={form.quantity} onChange={set('quantity')} /></label>
          <label>Agreed rate (Nu.)<input type="number" min={0} step="any" value={form.rate} onChange={set('rate')} placeholder="Blank = from Rate Analysis" /></label>
        </div>
        <datalist id="boq-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
        <datalist id="boq-headings">{[...new Set(items.map((i) => i.heading).filter(Boolean))].map((h) => <option key={h} value={h} />)}</datalist>
        <div className="wd-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || !record}><Plus size={15} /> Add item</button>
          <button type="button" className="btn btn-secondary" onClick={() => setPaste(paste == null ? '' : null)}>{paste == null ? 'Paste from Excel' : 'Close paste'}</button>
        </div>
        {paste != null && (
          <div className="wd-form">
            <label className="field">
              Copy these columns from Excel in this order: item no., description, unit, qty, rate. The rate may be blank. A row with only a description becomes a heading.
              <textarea rows={7} value={paste} onChange={(e) => setPaste(e.target.value)} />
            </label>
            {pasted.problems.length > 0 && <p className="wd-bad">{pasted.problems.length} row(s) can’t be read and will be left out: {pasted.problems.slice(0, 3).join('; ')}{pasted.problems.length > 3 ? '…' : ''}</p>}
            <button type="button" className="btn btn-primary" disabled={busy || !record || pasted.items.length === 0} onClick={async () => (await add(pasted.items)) && setPaste(null)}>
              Add {pasted.items.length} item{pasted.items.length === 1 ? '' : 's'}
            </button>
          </div>
        )}
      </form>

      <div className="card">
        <div className="wd-bar">
          <h3>{record?.project.name ?? 'BOQ'}</h3>
          {items.length > 8 && <input aria-label="Search the BOQ" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ maxWidth: 240 }} />}
          <strong>Total Nu. {money(total)}</strong>
        </div>
        {!record ? <p>Loading…</p> : items.length === 0 ? <p className="meta">No BOQ items yet. Add them above, or paste the whole BOQ from Excel.</p> : (
          <div className="table-scroll wd-boq-scroll">
            <table className="plan-table wd-boq" key={version}>
              <thead>
                <tr><th>Item no.</th><th>Description</th><th>Unit</th><th>BOQ qty</th><th>Agreed rate</th><th>Amount</th><th></th></tr>
              </thead>
              {headings.map((h) => (
                <tbody key={h}>
                  {h && <tr className="wd-heading"><td colSpan={7}>{h}</td></tr>}
                  {shown.filter((i) => i.heading === h).map((i) => (
                    <ItemRows key={i.id} item={i} all={items} busy={busy} open={open === i.id} onOpen={() => setOpen(open === i.id ? '' : i.id)} save={(b) => save(i.id, b)}
                      onDelete={() => confirm(`Delete ${i.description} from the BOQ?\n\nIts Rate Analysis goes with it. This cannot be undone.`) && run(() => send(`/api/work-done/boq/${i.id}`, 'DELETE'))} />
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function ItemRows({ item: i, all, busy, open, onOpen, save, onDelete }: { item: BoqRow; all: BoqRow[]; busy: boolean; open: boolean; onOpen: () => void; save: (b: object) => Promise<boolean>; onDelete: () => void }) {
  const cell = (label: string, key: 'itemNo' | 'description' | 'unit' | 'quantity' | 'rate', width: number, type: 'text' | 'number' = 'text') => (
    <input aria-label={`${label} of ${i.description}`} type={type} step="any" min={type === 'number' ? 0 : undefined} defaultValue={i[key] ?? ''} style={{ width }} disabled={key === 'unit' && i.used}
      title={key === 'unit' && i.used ? 'Work is already measured in this unit' : undefined}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onBlur={(e) => e.target.value.trim() !== String(i[key] ?? '') && save({ [key]: e.target.value })} />
  );
  const ra = rateAnalysis(i);
  const rate = boqRate(i);
  return (
    <>
      <tr style={{ opacity: i.active ? 1 : 0.55 }}>
        <td>{cell('Item no.', 'itemNo', 64)}</td>
        <td>
          {cell('Description', 'description', 230)}
          <button type="button" className="wd-add" aria-expanded={open} onClick={onOpen}>{open ? 'Close rate analysis' : ra ? `Rate analysis: Nu. ${money(ra.rate)}` : '+ Add rate analysis'}</button>
        </td>
        <td>{cell('Unit', 'unit', 62)}</td>
        <td>{cell('BOQ qty', 'quantity', 88, 'number')}</td>
        <td>{cell('Agreed rate', 'rate', 96, 'number')}</td>
        <td>{rate == null ? 'No rate' : money(r2(rate * i.quantity))}</td>
        <td>
          <span className="wd-actions">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => save({ active: !i.active })}>{i.active ? 'Deactivate' : 'Activate'}</button>
            {!i.used && <DeleteButton title={`Delete ${i.description}`} onClick={onDelete} />}
          </span>
        </td>
      </tr>
      {open && <tr className="wd-ra-row"><td colSpan={7}><RateEditor item={i} all={all} busy={busy} save={save} onClose={onOpen} /></td></tr>}
    </>
  );
}

type RaDraft = { kind: RaKind; description: string; unit: string; quantity: string; rate: string };

/** Bhutan Schedule of Rates method: labour, materials and machinery, then each percentage on the running total. */
function RateEditor({ item, all, busy, save, onClose }: { item: BoqRow; all: BoqRow[]; busy: boolean; save: (b: object) => Promise<boolean>; onClose: () => void }) {
  const [lines, setLines] = useState<RaDraft[]>(item.raLines.map((l) => ({ ...l, quantity: String(l.quantity), rate: String(l.rate) })));
  const [pct, setPct] = useState({ raFor: String(item.raFor), toolsPct: String(item.toolsPct), waterPct: String(item.waterPct), profitPct: String(item.profitPct) });
  const set = (k: number, c: Partial<RaDraft>) => setLines((l) => l.map((x, i) => (i === k ? { ...x, ...c } : x)));
  // Names used in the project's other analyses bring their unit and latest rate.
  const known = useMemo(() => new Map(all.flatMap((b) => b.raLines).map((l) => [`${l.kind}|${l.description.toLowerCase()}`, l])), [all]);
  const n = (v: string) => Number(v) || 0;
  const a = rateAnalysis({ raFor: n(pct.raFor) || 1, toolsPct: n(pct.toolsPct), waterPct: n(pct.waterPct), profitPct: n(pct.profitPct), raLines: lines.map((l) => ({ ...l, quantity: n(l.quantity), rate: n(l.rate) })) });
  const pctField = (key: keyof typeof pct, label: string) => (
    <label>{label}<input type="number" min={0} step="any" value={pct[key]} onChange={(e) => setPct((p) => ({ ...p, [key]: e.target.value }))} /></label>
  );
  return (
    <div className="wd-form">
      <p className="meta">Enter what is needed for the quantity analysed, at current market rates. For example, 10 m³ of concrete needs so many bags of cement and so many mason days.</p>
      {RA_KINDS.map((k) => (
        <div key={k.key}>
          <strong>{k.label}</strong>
          <datalist id={`ra-${k.key}`}>{[...known.values()].filter((l) => l.kind === k.key).map((l) => <option key={l.description} value={l.description} />)}</datalist>
          {lines.map((l, i) => l.kind === k.key && (
            <div key={i} className="wd-ra-line">
              <label>Description
                <input list={`ra-${k.key}`} value={l.description} onChange={(e) => {
                  const same = known.get(`${k.key}|${e.target.value.trim().toLowerCase()}`);
                  set(i, { description: e.target.value, ...(same && !l.rate ? { unit: same.unit, rate: String(same.rate) } : {}) });
                }} />
              </label>
              <label>Unit<input value={l.unit} placeholder={k.key === 'LABOUR' ? 'day' : k.key === 'MATERIAL' ? 'bag' : 'hour'} onChange={(e) => set(i, { unit: e.target.value })} /></label>
              <label>Qty<input type="number" min={0} step="any" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} /></label>
              <label>Rate (Nu.)<input type="number" min={0} step="any" value={l.rate} onChange={(e) => set(i, { rate: e.target.value })} /></label>
              <output>{money(r2(n(l.quantity) * n(l.rate)))}</output>
              <DeleteButton title={`Remove ${l.description || 'this line'}`} onClick={() => setLines((x) => x.filter((_, j) => j !== i))} />
            </div>
          ))}
          <button type="button" className="wd-add" onClick={() => setLines((l) => [...l, { kind: k.key, description: '', unit: k.key === 'LABOUR' ? 'day' : '', quantity: '', rate: '' }])}>+ Add {k.label.toLowerCase()}</button>
        </div>
      ))}
      <div className="form-grid">
        {pctField('raFor', `Quantity analysed (${normalUnit(item.unit)})`)}
        {pctField('toolsPct', 'Tools and wastage %')}
        {pctField('waterPct', 'Water %')}
        {pctField('profitPct', 'Profit and overhead %')}
      </div>
      {a && (
        <dl className="wd-steps">
          <div><dt>Labour + materials + machinery (A)</dt><dd>{money(a.a)}</dd></div>
          <div><dt>+ {pct.toolsPct || 0}% tools and wastage (B)</dt><dd>{money(a.b)}</dd></div>
          <div><dt>+ {pct.waterPct || 0}% water (C)</dt><dd>{money(a.c)}</dd></div>
          <div><dt>+ {pct.profitPct || 0}% profit and overhead</dt><dd>{money(a.total)}</dd></div>
          <div><dt>Rate per {item.unit} (÷ {qty(n(pct.raFor) || 1)})</dt><dd><strong>{money(a.rate)}</strong></dd></div>
        </dl>
      )}
      {item.rate != null && a && <p className="meta">The agreed rate of Nu. {money(item.rate)} is used for amounts. Clear it to use this one.</p>}
      <div className="wd-actions">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={async () => (await save({ ...pct, raLines: lines })) && onClose()}>Save rate analysis</button>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
