import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { issuedQuantity, usedQuantity } from '@/lib/toolRequisition';
import type { FifoBatch, FifoIssueAllocation, FifoIssueLog, FifoLedger, StoreAuditEntry } from '@/lib/fifoTypes';

/**
 * Stock batches (first in, first out) for the Store Section tab.
 *
 * ToolEquipment.quantity, the bills and the requisition lines stay the only
 * truth about stock. The batches are worked out from them: `reconcile` brings
 * the ledger in line with whatever has happened since it last ran — items
 * issued, undone, returned or deleted, bills added or deleted, a stock count
 * corrected in Master Data — so the two can never drift apart.
 *
 *   in the store = quantity − what is issued and not yet returned
 *                = what the item's batches have left
 */

type Tx = Prisma.TransactionClient;
const STARTED_KEY = 'store_fifo_started';
const LOCK = 7261001; // any fixed number: one ledger change at a time per site

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const r3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;
const EPS = 0.0005;
/** Today in Bhutan (UTC+6) — the server runs in UTC. */
export const today = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
export const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export type Ledger = { batches: FifoBatch[]; issues: FifoIssueLog[]; audit: StoreAuditEntry[]; actor: string };

export function audit(L: Ledger, action: StoreAuditEntry['action'], itemName: string, details: string, by = L.actor) {
  L.audit.push({ id: newId('aud'), timestamp: new Date().toISOString(), action, itemName, performedBy: by, details });
}

/** Oldest first; stock from before batches began counts as the oldest. */
const fifoOrder = (a: FifoBatch, b: FifoBatch) =>
  Number(b.auto === 'opening') - Number(a.auto === 'opening') || a.receivedDate.localeCompare(b.receivedDate) || a.createdAt.localeCompare(b.createdAt);

export const openBatches = (L: Ledger, toolId: string) => L.batches.filter((b) => b.toolId === toolId && b.qtyRemaining > EPS).sort(fifoOrder);

/** Takes `n` from one batch and records it on the issue. */
export function takeFrom(b: FifoBatch, n: number): FifoIssueAllocation {
  b.qtyRemaining = r3(b.qtyRemaining - n);
  return { batchId: b.id, supplier: b.supplier, receivedDate: b.receivedDate, qtyTaken: r3(n), landedUnitRate: b.landedUnitRate, cost: r2(n * b.landedUnitRate) };
}

/** Takes `n` oldest first. What no batch can cover is costed at `rate`. */
export function takeFifo(L: Ledger, toolId: string, n: number, rate: number): FifoIssueAllocation[] {
  const out: FifoIssueAllocation[] = [];
  let left = n;
  for (const b of openBatches(L, toolId)) {
    if (left <= EPS) break;
    const take = Math.min(b.qtyRemaining, left);
    out.push(takeFrom(b, take));
    left = r3(left - take);
  }
  if (left > EPS) out.push({ batchId: '', supplier: 'Not in a batch', receivedDate: today(), qtyTaken: left, landedUnitRate: rate, cost: r2(left * rate) });
  return out;
}

export function recost(log: FifoIssueLog) {
  log.totalQty = r3(log.allocations.reduce((s, a) => s + a.qtyTaken, 0));
  log.totalFifoCost = r2(log.allocations.reduce((s, a) => s + a.cost, 0));
  log.avgFifoRate = log.totalQty > 0 ? r2(log.totalFifoCost / log.totalQty) : 0;
}

type ToolLite = { id: string; name: string; code: string | null; unit: string | null; rate: number | null; quantity: number | null };

function autoBatch(L: Ledger, t: ToolLite, n: number, rate: number, auto: 'opening' | 'adjust', supplier: string) {
  const same = L.batches.find((b) => b.toolId === t.id && b.auto === auto && b.supplier === supplier && b.landedUnitRate === rate && b.receivedDate === today());
  if (same) {
    same.qtyReceived = r3(same.qtyReceived + n);
    same.qtyRemaining = r3(same.qtyRemaining + n);
    same.landedTotal = r2(same.qtyReceived * rate);
    return;
  }
  L.batches.push({
    id: newId('b'),
    toolId: t.id,
    itemName: t.name,
    itemCode: t.code,
    unit: t.unit,
    receivedDate: today(),
    supplier,
    invoiceNo: '',
    qtyReceived: r3(n),
    qtyRemaining: r3(n),
    baseRate: rate,
    bstPct: 0,
    bstAmount: 0,
    transportCharge: 0,
    loadingCharge: 0,
    unloadingCharge: 0,
    landedTotal: r2(n * rate),
    landedUnitRate: rate,
    auto,
    createdAt: new Date().toISOString(),
    createdBy: 'System',
  });
}

/** Puts `n` of an issue back into the batches it came from, last taken first. */
function giveBack(L: Ledger, t: ToolLite, log: FifoIssueLog, n: number) {
  let left = n;
  for (let i = log.allocations.length - 1; i >= 0 && left > EPS; i--) {
    const a = log.allocations[i];
    const back = Math.min(a.qtyTaken, left);
    if (t.quantity != null) {
      const b = a.batchId ? L.batches.find((x) => x.id === a.batchId) : undefined;
      if (b) b.qtyRemaining = r3(b.qtyRemaining + back);
      else autoBatch(L, t, back, a.landedUnitRate, 'adjust', 'Put back in store');
    }
    a.qtyTaken = r3(a.qtyTaken - back);
    a.cost = r2(a.qtyTaken * a.landedUnitRate);
    left = r3(left - back);
  }
  log.allocations = log.allocations.filter((a) => a.qtyTaken > EPS);
  recost(log);
}

/** Undoes returns recorded as used stock (the requisition was reopened). Returns what is still to be issued. */
function undoUsedReturns(L: Ledger, log: FifoIssueLog, n: number) {
  let left = n;
  const returns = [...(log.returns ?? [])];
  while (left > EPS && returns.length) {
    const r = returns[returns.length - 1];
    const back = Math.min(r.qtyReturned, left);
    const b = L.batches.find((x) => x.id === r.batchId);
    if (b) {
      b.qtyReceived = r3(Math.max(0, b.qtyReceived - back));
      b.qtyRemaining = r3(Math.max(0, b.qtyRemaining - back));
      b.landedTotal = r2(b.qtyReceived * b.landedUnitRate);
      if (b.qtyReceived <= EPS) L.batches = L.batches.filter((x) => x !== b);
    }
    if (r.qtyReturned - back <= EPS) returns.pop();
    else {
      const q = r3(r.qtyReturned - back);
      returns[returns.length - 1] = {
        ...r,
        qtyReturned: q,
        depreciationAmount: r2(q * (r.originalRate - r.depreciatedUnitRate)),
        returnValue: r2(q * r.depreciatedUnitRate),
      };
    }
    log.returnedQty = r3((log.returnedQty ?? 0) - back);
    left = r3(left - back);
  }
  log.returns = returns;
  return left;
}

type LineRow = Awaited<ReturnType<typeof loadLines>>[number];
type ReceiptLineRow = Awaited<ReturnType<typeof loadReceiptLines>>[number];

const loadLines = (tx: Tx, toolIds: string[] | null) =>
  tx.workDistributionGroupTool.findMany({
    where: { ...(toolIds ? { toolId: { in: toolIds } } : {}), issued: true },
    select: {
      id: true,
      toolId: true,
      quantityRequested: true,
      issued: true,
      quantityIssued: true,
      returned: true,
      quantityReturned: true,
      beforeBatches: true,
      entryItem: { select: { text: true } },
      group: {
        select: {
          siteLocation: true,
          orgNode: { select: { name: true } },
          workDistribution: { select: { distributionDate: true } },
          sourceEntry: { select: { topic: true, linkedTopic: { select: { name: true } }, orgNode: { select: { name: true } } } },
        },
      },
    },
  });

const loadReceiptLines = (tx: Tx, toolIds: string[] | null) =>
  tx.storeReceiptLine.findMany({
    where: { toolId: toolIds ? { in: toolIds } : { not: null } },
    select: {
      id: true,
      toolId: true,
      quantity: true,
      rate: true,
      unit: true,
      batched: true,
      receipt: {
        select: {
          receivedOn: true,
          supplier: true,
          invoiceNo: true,
          gstPct: true,
          transportCharge: true,
          loadingCharge: true,
          unloadingCharge: true,
          createdBy: { select: { name: true } },
          lines: { select: { quantity: true, rate: true } },
        },
      },
    },
  });

/** A bill line's batch: GST on its own value, the bill's charges shared by value. */
function batchFromBill(l: ReceiptLineRow, t: ToolLite): FifoBatch {
  const base = l.quantity * (l.rate ?? 0);
  const total = l.receipt.lines.reduce((s, x) => s + x.quantity * (x.rate ?? 0), 0);
  const share = total > 0 ? base / total : 1 / Math.max(1, l.receipt.lines.length);
  const gst = r2(base * (l.receipt.gstPct / 100));
  const [transport, loading, unloading] = [l.receipt.transportCharge, l.receipt.loadingCharge, l.receipt.unloadingCharge].map((c) => r2(c * share));
  const landed = r2(base + gst + transport + loading + unloading);
  return {
    id: `rl_${l.id}`,
    receiptLineId: l.id,
    toolId: t.id,
    itemName: t.name,
    itemCode: t.code,
    unit: l.unit || t.unit,
    receivedDate: l.receipt.receivedOn.toISOString().slice(0, 10),
    supplier: l.receipt.supplier,
    invoiceNo: l.receipt.invoiceNo ?? '',
    qtyReceived: l.quantity,
    qtyRemaining: l.quantity,
    baseRate: l.rate ?? 0,
    bstPct: l.receipt.gstPct,
    bstAmount: gst,
    transportCharge: transport,
    loadingCharge: loading,
    unloadingCharge: unloading,
    landedTotal: landed,
    landedUnitRate: l.quantity > 0 ? r2(landed / l.quantity) : 0,
    createdAt: new Date().toISOString(),
    createdBy: l.receipt.createdBy?.name ?? 'Store',
  };
}

function newLineLog(l: LineRow, t: ToolLite, by: string): FifoIssueLog {
  const g = l.group;
  const site = (g.sourceEntry ? g.sourceEntry.linkedTopic?.name || g.sourceEntry.topic : g.siteLocation) || '';
  const unit = g.sourceEntry?.orgNode?.name || g.orgNode.name;
  return {
    id: `iss_${l.id}`,
    lineId: l.id,
    toolId: t.id,
    itemName: t.name,
    unit: t.unit,
    issueDate: g.workDistribution.distributionDate.toISOString().slice(0, 10),
    issuedTo: [site, unit].filter(Boolean).join(' · ') || 'Site',
    issuedSite: site || unit,
    issuedPerson: '',
    purpose: l.entryItem?.text ?? '',
    totalQty: 0,
    totalFifoCost: 0,
    avgFifoRate: 0,
    allocations: [],
    createdAt: new Date().toISOString(),
    createdBy: by,
  };
}

/** Brings the ledger in line with stock, bills and requisitions. Doing it twice changes nothing. */
async function reconcile(L: Ledger, tx: Tx, toolIds: string[] | null) {
  const [tools, lines, receiptLines] = await Promise.all([
    tx.toolEquipment.findMany({
      where: toolIds ? { id: { in: toolIds } } : {},
      select: { id: true, name: true, code: true, unit: true, rate: true, quantity: true },
    }),
    loadLines(tx, toolIds),
    loadReceiptLines(tx, toolIds),
  ]);
  const group = <T extends { toolId: string | null }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) if (r.toolId) m.set(r.toolId, [...(m.get(r.toolId) ?? []), r]);
    return m;
  };
  const linesOf = group(lines);
  const receiptsOf = group(receiptLines);
  const logByLine = new Map(L.issues.filter((i) => i.lineId).map((i) => [i.lineId!, i]));
  const issuesOf = group(L.issues);
  const newlyBatched: string[] = [];

  // Items deleted from Master Data: nothing left to count.
  const known = new Set(tools.map((t) => t.id));
  if (L.batches.some((b) => !known.has(b.toolId))) L.batches = L.batches.filter((b) => known.has(b.toolId));

  for (const t of tools) {
    const rate = t.rate ?? 0;
    const hadBatches = L.batches.some((b) => b.toolId === t.id);

    // Bills: a batch per new line; a deleted bill's batch goes with it.
    const bills = receiptsOf.get(t.id) ?? [];
    const billIds = new Set(bills.map((l) => l.id));
    for (const l of bills) {
      if (!l.batched) {
        newlyBatched.push(l.id);
        if (t.quantity == null || L.batches.some((b) => b.receiptLineId === l.id)) continue;
        const b = batchFromBill(l, t);
        L.batches.push(b);
        audit(L, 'STOCK_IN', t.name, `Bill from ${b.supplier}${b.invoiceNo ? ` (${b.invoiceNo})` : ''}: +${l.quantity} ${b.unit || 'units'} @ Nu. ${b.landedUnitRate}/unit`, b.createdBy);
      }
    }
    for (const b of L.batches.filter((x) => x.toolId === t.id && x.receiptLineId)) {
      const l = bills.find((x) => x.id === b.receiptLineId);
      if (l) {
        // The bill's own details can be corrected later.
        b.supplier = l.receipt.supplier;
        b.invoiceNo = l.receipt.invoiceNo ?? '';
        b.receivedDate = l.receipt.receivedOn.toISOString().slice(0, 10);
      } else if (!billIds.has(b.receiptLineId!)) {
        L.batches = L.batches.filter((x) => x !== b);
        audit(L, 'BATCH_DELETED', t.name, `Bill from ${b.supplier}${b.invoiceNo ? ` (${b.invoiceNo})` : ''} was deleted (${b.qtyRemaining} of ${b.qtyReceived} was left)`);
      }
    }
    for (const b of L.batches) {
      if (b.toolId === t.id && (b.itemName !== t.name || b.itemCode !== t.code)) {
        b.itemName = t.name;
        b.itemCode = t.code;
      }
    }

    // Requisitions: what each line should have taken against what it has.
    const itsLines = linesOf.get(t.id) ?? [];
    const lineIds = new Set(itsLines.map((l) => l.id));
    const toTake: { log: FifoIssueLog; n: number }[] = [];
    let out = 0;
    for (const l of itsLines) {
      const issued = issuedQuantity(l) ?? 0;
      if (!l.returned) out += issued;
      let log = logByLine.get(l.id);
      if (!log && l.beforeBatches && l.returned) continue;
      const want = l.returned ? usedQuantity(l) : issued;
      const has = log ? r3(log.totalQty - (log.returnedQty ?? 0)) : 0;
      let delta = r3(want - has);
      if (Math.abs(delta) <= EPS) continue;
      if (delta < 0) {
        giveBack(L, t, log!, -delta);
        audit(L, 'STOCK_RETURN', t.name, `${-delta} ${t.unit || 'units'} back from ${log!.issuedTo}`);
        continue;
      }
      if (log?.returns?.length) delta = undoUsedReturns(L, log, delta);
      if (delta <= EPS) continue;
      if (!log) {
        log = newLineLog(l, t, L.actor);
        L.issues.push(log);
        logByLine.set(l.id, log);
      }
      toTake.push({ log, n: delta });
    }
    const taking = r3(toTake.reduce((s, x) => s + x.n, 0));
    const inBatches = () => r3(L.batches.reduce((s, b) => s + (b.toolId === t.id ? b.qtyRemaining : 0), 0));
    const inStore = Math.max(0, r3((t.quantity ?? 0) - out));

    // Lines that no longer exist. Their quantity goes back only if stock says
    // it did: deleting a whole Work Distribution leaves used stock used.
    let surplus = r3(inStore + taking - inBatches());
    for (const log of issuesOf.get(t.id) ?? []) {
      if (!log.lineId || lineIds.has(log.lineId)) continue;
      const net = r3(log.totalQty - (log.returnedQty ?? 0));
      if (t.quantity == null || net <= surplus + EPS) {
        giveBack(L, t, log, net);
        surplus = r3(surplus - net);
        L.issues = L.issues.filter((x) => x !== log);
        if (net > EPS) audit(L, 'STOCK_RETURN', t.name, `${net} ${t.unit || 'units'} put back — requisition for ${log.issuedTo} was undone or deleted`);
      } else {
        delete log.lineId;
      }
    }

    if (t.quantity != null) {
      // Anything still unexplained is a stock count changed elsewhere.
      if (surplus > EPS) {
        const first = !hadBatches && !(issuesOf.get(t.id)?.length);
        autoBatch(L, t, surplus, rate, first ? 'opening' : 'adjust', first ? 'Opening Stock' : 'Stock count adjustment');
        if (!first) audit(L, 'STOCK_ADJUSTED', t.name, `Stock count is ${surplus} ${t.unit || 'units'} more than the batches — added at Nu. ${rate}/unit`);
      } else if (surplus < -EPS) {
        let less = -surplus;
        const order = openBatches(L, t.id).sort((a, b) => Number(b.auto === 'adjust') - Number(a.auto === 'adjust'));
        for (const b of order) {
          if (less <= EPS) break;
          const n = Math.min(b.qtyRemaining, less);
          b.qtyRemaining = r3(b.qtyRemaining - n);
          less = r3(less - n);
        }
        audit(L, 'STOCK_ADJUSTED', t.name, `Stock count is ${r3(-surplus)} ${t.unit || 'units'} less than the batches — taken off`);
      }
    } else {
      for (const b of L.batches) if (b.toolId === t.id) b.qtyRemaining = 0;
    }

    for (const { log, n } of toTake) {
      log.allocations = [...log.allocations, ...takeFifo(L, t.id, n, rate)];
      recost(log);
      audit(L, 'STOCK_OUT', t.name, `Issued -${n} ${t.unit || 'units'} to ${log.issuedTo} (Cost: Nu. ${log.totalFifoCost})`);
    }
  }
  // A line put back to "not issued" keeps no record of an issue.
  L.issues = L.issues.filter((i) => !i.lineId || i.totalQty > EPS);
  if (newlyBatched.length) await tx.storeReceiptLine.updateMany({ where: { id: { in: newlyBatched } }, data: { batched: true } });
}

/** From here on stock is kept in batches; everything already closed stays out of them. */
async function begin(tx: Tx) {
  if (await tx.systemSetting.findUnique({ where: { key: STARTED_KEY }, select: { key: true } })) return;
  await tx.workDistributionGroupTool.updateMany({ where: { returned: true }, data: { beforeBatches: true } });
  await tx.storeReceiptLine.updateMany({ data: { batched: true } });
  await tx.systemSetting.create({ data: { key: STARTED_KEY, value: { at: new Date().toISOString() } } });
}

/**
 * Runs `fn` on an up-to-date ledger, one at a time per site, and saves what
 * changed. `toolIds` limits the work to those items; null = every item.
 */
export async function withLedger<T>(toolIds: string[] | null, actor: string, fn?: (L: Ledger, tx: Tx) => Promise<T>): Promise<T | undefined> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK}::bigint)`;
      await begin(tx);
      const rows = await tx.storeLedgerRow.findMany({
        where: { kind: { in: ['batch', 'issue'] }, ...(toolIds ? { toolId: { in: toolIds } } : {}) },
        orderBy: { createdAt: 'asc' },
      });
      const before = new Map(rows.map((r) => [r.id, JSON.stringify(r.data)]));
      // Plain copies, so that comparing with `before` afterwards sees every change.
      const L: Ledger = {
        batches: rows.filter((r) => r.kind === 'batch').map((r) => ({ ...(r.data as unknown as FifoBatch) })),
        issues: rows.filter((r) => r.kind === 'issue').map((r) => JSON.parse(JSON.stringify(r.data)) as FifoIssueLog),
        audit: [],
        actor,
      };
      await reconcile(L, tx, toolIds);
      const result = fn ? await fn(L, tx) : undefined;
      if (fn) await reconcile(L, tx, toolIds);

      const after = [...L.batches.map((d) => ({ kind: 'batch', d })), ...L.issues.map((d) => ({ kind: 'issue', d }))];
      const ids = new Set(after.map((x) => x.d.id));
      const gone = [...before.keys()].filter((id) => !ids.has(id));
      if (gone.length) await tx.storeLedgerRow.deleteMany({ where: { id: { in: gone } } });
      const fresh = after.filter((x) => !before.has(x.d.id));
      await tx.storeLedgerRow.createMany({
        data: [
          ...fresh.map((x) => ({ id: x.d.id, kind: x.kind, toolId: x.d.toolId, data: x.d as unknown as Prisma.InputJsonValue })),
          ...L.audit.map((a) => ({ id: a.id, kind: 'audit', data: a as unknown as Prisma.InputJsonValue })),
        ],
      });
      for (const x of after) {
        const was = before.get(x.d.id);
        if (was !== undefined && !sameJson(was, x.d)) {
          await tx.storeLedgerRow.update({ where: { id: x.d.id }, data: { toolId: x.d.toolId, data: x.d as unknown as Prisma.InputJsonValue } });
        }
      }
      return result;
    },
    { maxWait: 15_000, timeout: 60_000 }
  );
}

/** Postgres reorders the keys of stored JSON, so compare with keys sorted. */
function sameJson(was: string, now: unknown) {
  const sorted = (v: any): any =>
    Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => [k, sorted(v[k])])) : v;
  return JSON.stringify(sorted(JSON.parse(was))) === JSON.stringify(sorted(now));
}

export async function readLedger(): Promise<FifoLedger> {
  const [rows, logs] = await Promise.all([
    prisma.storeLedgerRow.findMany({ where: { kind: { in: ['batch', 'issue'] } }, orderBy: { createdAt: 'asc' }, select: { kind: true, data: true } }),
    prisma.storeLedgerRow.findMany({ where: { kind: 'audit' }, orderBy: { createdAt: 'desc' }, take: 1000, select: { data: true } }),
  ]);
  return {
    batches: rows.filter((r) => r.kind === 'batch').map((r) => r.data as unknown as FifoBatch).sort(fifoOrder),
    issues: rows
      .filter((r) => r.kind === 'issue')
      .map((r) => r.data as unknown as FifoIssueLog)
      .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.createdAt.localeCompare(a.createdAt)),
    auditLogs: logs.map((r) => r.data as unknown as StoreAuditEntry).sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
  };
}

/**
 * Call before the first change to stock, so that what is already there is
 * recorded as opening stock and the change itself is not mistaken for it.
 */
export async function startBatches(actor: string) {
  try {
    if (!(await prisma.systemSetting.findUnique({ where: { key: STARTED_KEY }, select: { key: true } }))) await withLedger(null, actor);
  } catch (e) {
    console.error('Stock batches could not be started', e);
  }
}

/**
 * Call after stock has changed. A failure here never fails the change itself:
 * the next change to the item, or opening Store Section, catches up.
 */
export async function syncBatches(toolIds: (string | null | undefined)[], actor: string) {
  const ids = [...new Set(toolIds.filter((x): x is string => !!x))];
  if (!ids.length) return;
  try {
    await withLedger(ids, actor);
  } catch (e) {
    console.error('Stock batches not updated yet', e);
  }
}
