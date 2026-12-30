import { NextRequest, NextResponse } from 'next/server';
import type { Prisma, ToolEquipment } from '@prisma/client';
import { notStore, parseDay, storeSession } from '@/lib/storeAccess';
import { canManageStoreProcurementMasterData } from '@/lib/org';
import { prisma } from '@/lib/prisma';
import { oldSafetyNodeIds } from '@/lib/safetyStore';
import { generateItemCode } from '@/lib/itemCode';
import { itemKey } from '@/lib/storeStock';
import { claimedQuantity, issuedQuantity } from '@/lib/toolRequisition';
import { audit, newId, openBatches, r2, r3, readLedger, recost, takeFifo, takeFrom, today, withLedger, type Ledger } from '@/lib/fifoLedger';
import type { Condition, FifoBatch, FifoIssueAllocation, FifoIssueLog, FifoIssueReturn } from '@/lib/fifoTypes';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Tx = Prisma.TransactionClient;
type Tool = ToolEquipment;

/** Stops the action and undoes everything it did; the message goes to the person. */
class Stop extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const text = (v: unknown) => String(v ?? '').trim();
const blank = (v: unknown) => v === undefined || v === null || v === '';
function num(v: unknown, label: string, fallback = 0): number {
  if (blank(v)) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Stop(`${label} must be 0 or more.`);
  return n;
}
const optional = (v: unknown, label: string) => (blank(v) ? null : num(v, label));
function day(v: unknown): string {
  if (blank(v)) return today();
  const s = String(v).slice(0, 10);
  if (!parseDay(s)) throw new Stop('Enter a valid date.');
  return s;
}
const condition = (v: unknown): Condition => (v === 'Good' || v === 'Damaged' ? v : 'Used');

async function mustFind(tx: Tx, id: string): Promise<Tool> {
  const t = id ? await tx.toolEquipment.findUnique({ where: { id } }) : null;
  if (!t) throw new Stop('Select an item.', 404);
  return t;
}

/** Held by requisitions (asked for or issued), and the part of it already handed out. */
async function held(tx: Tx, toolId: string) {
  const rows = await tx.workDistributionGroupTool.findMany({ where: { toolId, returned: false } });
  return {
    claimed: rows.reduce((s, r) => s + claimedQuantity(r), 0),
    out: rows.reduce((s, r) => s + (issuedQuantity(r) ?? 0), 0),
  };
}

/** Adds to (or takes off) an item's stock. An untracked item starts being counted. */
async function moveStock(tx: Tx, t: Tool, by: number, data: Prisma.ToolEquipmentUpdateInput = {}) {
  if (t.quantity == null) {
    const { out } = await held(tx, t.id);
    await tx.toolEquipment.update({ where: { id: t.id }, data: { ...data, quantity: r3(out + by) } });
  } else await tx.toolEquipment.update({ where: { id: t.id }, data: { ...data, quantity: { increment: by } } });
}

/** The same item (name + specification) in another store, added there if missing. */
async function inStore(tx: Tx, t: Tool, orgNodeId: string | null): Promise<Tool> {
  if ((t.orgNodeId ?? null) === orgNodeId) return t;
  if (orgNodeId && !(await tx.orgNode.findUnique({ where: { id: orgNodeId }, select: { id: true } }))) throw new Stop('That store was not found.');
  const there = (await tx.toolEquipment.findMany({ where: { orgNodeId } })).filter((x) => itemKey(x.name, x.specification) === itemKey(t.name, t.specification));
  const found = there.find((x) => x.active) ?? there[0];
  if (found) return found;
  return tx.toolEquipment.create({
    data: {
      code: await generateItemCode(t.name),
      name: t.name,
      specification: t.specification,
      unit: t.unit,
      rate: t.rate,
      minStock: t.minStock,
      quantity: 0,
      orgNodeId,
      order: await tx.toolEquipment.count(),
    },
  });
}

async function storeName(tx: Tx, orgNodeId: string | null) {
  return (orgNodeId && (await tx.orgNode.findUnique({ where: { id: orgNodeId }, select: { name: true } }))?.name) || 'Shared';
}

function makeBatch(L: Ledger, t: Tool, x: Partial<FifoBatch> & { qty: number }): FifoBatch {
  const { qty, ...rest } = x;
  const baseRate = rest.baseRate ?? 0;
  const base = qty * baseRate;
  const bstPct = rest.bstPct ?? 0;
  const bstAmount = r2(base * (bstPct / 100));
  const landedTotal = r2(base + bstAmount + (rest.transportCharge ?? 0) + (rest.loadingCharge ?? 0) + (rest.unloadingCharge ?? 0));
  const b: FifoBatch = {
    transportCharge: 0,
    loadingCharge: 0,
    unloadingCharge: 0,
    invoiceNo: '',
    supplier: 'Supplier',
    receivedDate: today(),
    unit: t.unit,
    ...rest,
    id: newId('b'),
    toolId: t.id,
    itemName: t.name,
    itemCode: t.code,
    baseRate,
    bstPct,
    bstAmount,
    landedTotal,
    landedUnitRate: r2(landedTotal / qty),
    qtyReceived: qty,
    qtyRemaining: qty,
    createdAt: new Date().toISOString(),
    createdBy: L.actor,
  };
  L.batches.push(b);
  return b;
}

/** Moves `takes` to the other store as batches of their own, at the same cost. */
async function transfer(L: Ledger, tx: Tx, src: Tool, destStoreId: string | null, allocations: FifoIssueAllocation[], date: string, purpose: string, person: string) {
  const qty = r3(allocations.reduce((s, a) => s + a.qtyTaken, 0));
  const dest = await inStore(tx, src, destStoreId);
  const [from, to] = await Promise.all([storeName(tx, src.orgNodeId), storeName(tx, destStoreId)]);
  await moveStock(tx, await mustFind(tx, src.id), -qty);
  await moveStock(tx, dest, qty, { active: true, ...(dest.rate == null ? { rate: src.rate } : {}) });
  for (const a of allocations) {
    const b = L.batches.find((x) => x.id === a.batchId);
    makeBatch(L, dest, {
      qty: a.qtyTaken,
      baseRate: a.landedUnitRate,
      receivedDate: date,
      supplier: `Transfer from ${from}`,
      invoiceNo: purpose ? `TR - ${purpose}` : 'Store Transfer',
      ...(b?.isUsedReturn
        ? { isUsedReturn: true, condition: b.condition, depreciationPct: b.depreciationPct, originalRate: b.originalRate, returnedFromSite: b.returnedFromSite }
        : {}),
    });
  }
  const log: FifoIssueLog = {
    id: newId('iss'),
    toolId: src.id,
    itemName: src.name,
    unit: src.unit,
    issueDate: date,
    issuedTo: `Transfer → ${to}`,
    issuedSite: to,
    issuedPerson: person,
    purpose: purpose || `Store transfer (${from} → ${to})`,
    transfer: true,
    totalQty: 0,
    totalFifoCost: 0,
    avgFifoRate: 0,
    allocations,
    createdAt: new Date().toISOString(),
    createdBy: L.actor,
  };
  recost(log);
  L.issues.push(log);
  audit(L, 'STOCK_OUT', src.name, `Transferred -${qty} ${src.unit || 'units'} from ${from} → ${to} (Value: Nu. ${log.totalFifoCost})`);
  return log;
}

async function addBatch(L: Ledger, tx: Tx, body: any) {
  const qty = r3(num(body.qty, 'Quantity'));
  if (!(qty > 0)) throw new Stop('Enter quantity > 0.');
  const baseRate = num(body.baseRate, 'Rate');
  const minStock = optional(body.minStock, 'Low stock alert');
  const unit = text(body.unit);
  const receivedDate = day(body.receivedDate);
  const store = body.targetOrgNodeId === undefined ? undefined : text(body.targetOrgNodeId) || null;

  let tool: Tool;
  if (text(body.toolId)) {
    tool = await mustFind(tx, text(body.toolId));
    if (store !== undefined) tool = await inStore(tx, tool, store);
  } else {
    const n = body.newItem ?? {};
    const name = text(n.name);
    if (!name) throw new Stop('Select an item or enter a new item name.');
    const orgNodeId = text(n.orgNodeId) || null;
    const same = (await tx.toolEquipment.findMany({ where: { orgNodeId } })).find((x) => itemKey(x.name, x.specification) === itemKey(name, text(n.specification)));
    if (same) tool = same;
    else {
      tool = await tx.toolEquipment.create({
        data: {
          code: await freshCode(tx, text(n.code), name),
          name,
          unit: text(n.unit) || unit || null,
          specification: text(n.specification) || null,
          orgNodeId,
          quantity: 0,
          rate: baseRate,
          minStock,
          order: await tx.toolEquipment.count(),
        },
      });
      audit(L, 'ITEM_ADDED', name, `Created during Stock In (${tool.code})`);
    }
  }

  const used = !!body.isUsedReturn;
  await moveStock(tx, tool, qty, {
    active: true,
    // The price it was bought at, as Bills / Received does — GST and charges belong to the batch.
    ...(used ? {} : { rate: baseRate }),
    ...(unit ? { unit } : {}),
    ...(minStock != null ? { minStock } : {}),
  });
  tool = await mustFind(tx, tool.id);
  const u = tool.unit || 'units';

  if (used) {
    const from = text(body.returnedFromSite) || 'Other Site (HO)';
    const originalRate = blank(body.originalRate) ? baseRate : num(body.originalRate, 'Original rate');
    const depreciationPct = Math.min(100, num(body.depreciationPct, 'Depreciation'));
    const depreciationPerUnit = r2(originalRate * (depreciationPct / 100));
    const cond = condition(body.condition);
    const ref = text(body.invoiceNo);
    const batch = makeBatch(L, tool, {
      qty,
      baseRate: Math.max(0, r2(originalRate - depreciationPerUnit)),
      receivedDate,
      supplier: `Returned (Used) - ${from}`,
      invoiceNo: `HO-RET (${cond})${ref ? ` - ${ref}` : ''}`,
      isUsedReturn: true,
      condition: cond,
      depreciationPct,
      depreciationPerUnit,
      originalRate,
      returnedFromSite: from,
    });
    audit(L, 'STOCK_RETURN', tool.name, `Used stock in: +${qty} ${u} from ${from} (${cond}), Nu. ${originalRate} → Nu. ${batch.landedUnitRate}/unit (${depreciationPct}% depreciation)`);
    return { batch };
  }

  const x = {
    qty,
    baseRate,
    bstPct: num(body.bstPct, 'GST'),
    transportCharge: num(body.transportCharge, 'Transport'),
    loadingCharge: num(body.loadingCharge, 'Loading'),
    unloadingCharge: num(body.unloadingCharge, 'Unloading'),
    receivedDate,
    supplier: text(body.supplier) || 'Supplier',
    invoiceNo: text(body.invoiceNo),
  };
  if (body.createNewBatch === false) {
    const b = L.batches.find((y) => y.id === text(body.targetBatchId) && y.toolId === tool.id);
    if (!b) throw new Stop('Choose the batch to add this stock to.');
    if (b.receiptLineId) throw new Stop('That batch belongs to a bill. Add this stock as a new batch instead.');
    const base = r2(qty * baseRate);
    const gst = r2(base * (x.bstPct / 100));
    const oldBase = b.qtyReceived * b.baseRate;
    b.landedTotal = r2(b.landedTotal + base + gst + x.transportCharge + x.loadingCharge + x.unloadingCharge);
    b.qtyReceived = r3(b.qtyReceived + qty);
    b.qtyRemaining = r3(b.qtyRemaining + qty);
    b.baseRate = r2((oldBase + base) / b.qtyReceived);
    b.bstAmount = r2(b.bstAmount + gst);
    b.bstPct = oldBase + base > 0 ? r2((b.bstAmount / (oldBase + base)) * 100) : x.bstPct;
    b.transportCharge = r2(b.transportCharge + x.transportCharge);
    b.loadingCharge = r2(b.loadingCharge + x.loadingCharge);
    b.unloadingCharge = r2(b.unloadingCharge + x.unloadingCharge);
    b.landedUnitRate = r2(b.landedTotal / b.qtyReceived);
    audit(L, 'STOCK_IN', tool.name, `Added to the batch of ${b.receivedDate}: +${qty} ${u} (Supplier: ${x.supplier}); it now costs Nu. ${b.landedUnitRate}/unit`);
    return { batch: b, merged: true };
  }
  const batch = makeBatch(L, tool, x);
  audit(L, 'STOCK_IN', tool.name, `Stock In: +${qty} ${u} @ Nu. ${batch.landedUnitRate}/unit (Total Nu. ${batch.landedTotal}, GST ${batch.bstPct}%, Supplier: ${batch.supplier})`);
  return { batch };
}

function ownBatch(L: Ledger, id: string) {
  const b = L.batches.find((x) => x.id === id);
  if (!b) throw new Stop('Batch not found.', 404);
  if (b.receiptLineId) throw new Stop('This stock came from a bill. Delete the bill in Bills / Received and record it again to change it.', 409);
  return b;
}

/** Stops stock going below what requisitions are holding. */
async function roomFor(tx: Tx, t: Tool, less: number, what: string) {
  const { claimed } = await held(tx, t.id);
  const free = r3((t.quantity ?? 0) - claimed);
  if (less > free + 0.0005) {
    throw new Stop(`${what}: only ${Math.max(0, free)} ${t.unit || ''} of ${t.name} is free${claimed ? ` (${claimed} is held by requisitions)` : ''}.`.replace(/ +/g, ' '), 409);
  }
}

async function editBatch(L: Ledger, tx: Tx, body: any) {
  const b = ownBatch(L, text(body.batchId));
  const tool = await mustFind(tx, b.toolId);
  const qty = r3(num(body.qtyReceived, 'Quantity', b.qtyReceived));
  const gone = r3(b.qtyReceived - b.qtyRemaining);
  if (!(qty > 0)) throw new Stop('Enter quantity > 0.');
  if (qty < gone) throw new Stop(`${gone} ${b.unit || 'units'} of this batch are already issued, so it can't be less than that.`, 409);
  const diff = r3(qty - b.qtyReceived);
  if (diff < 0) await roomFor(tx, tool, -diff, 'Cannot reduce this batch');
  const was = { qty: b.qtyReceived, rate: b.landedUnitRate };
  b.receivedDate = blank(body.receivedDate) ? b.receivedDate : day(body.receivedDate);
  b.supplier = body.supplier === undefined ? b.supplier : text(body.supplier) || 'Supplier';
  b.invoiceNo = body.invoiceNo === undefined ? b.invoiceNo : text(body.invoiceNo);
  b.baseRate = num(body.baseRate, 'Rate', b.baseRate);
  b.bstPct = num(body.bstPct, 'GST', b.bstPct);
  b.transportCharge = num(body.transportCharge, 'Transport', b.transportCharge);
  b.loadingCharge = num(body.loadingCharge, 'Loading', b.loadingCharge);
  b.unloadingCharge = num(body.unloadingCharge, 'Unloading', b.unloadingCharge);
  b.qtyReceived = qty;
  b.qtyRemaining = r3(qty - gone);
  b.bstAmount = r2(qty * b.baseRate * (b.bstPct / 100));
  b.landedTotal = r2(qty * b.baseRate + b.bstAmount + b.transportCharge + b.loadingCharge + b.unloadingCharge);
  b.landedUnitRate = r2(b.landedTotal / qty);
  if (diff) await moveStock(tx, tool, diff);
  audit(L, 'BATCH_EDITED', b.itemName, `Batch of ${b.receivedDate}: Qty ${was.qty} → ${qty}, Rate Nu. ${was.rate} → Nu. ${b.landedUnitRate}, Supplier: ${b.supplier}`);
  return { batch: b };
}

async function deleteBatch(L: Ledger, tx: Tx, body: any) {
  const b = ownBatch(L, text(body.batchId));
  const tool = await mustFind(tx, b.toolId);
  if (b.qtyRemaining > 0) {
    await roomFor(tx, tool, b.qtyRemaining, 'Cannot delete this batch');
    await moveStock(tx, tool, -b.qtyRemaining);
  }
  L.batches = L.batches.filter((x) => x !== b);
  audit(L, 'BATCH_DELETED', b.itemName, `Deleted batch of ${b.receivedDate} (${b.qtyRemaining} ${b.unit || 'units'} left, Nu. ${b.landedUnitRate}/unit)`);
  return {};
}

async function stockOut(L: Ledger, tx: Tx, body: any) {
  const tool = await mustFind(tx, text(body.toolId));
  const qty = r3(num(body.issueQty, 'Quantity'));
  if (!(qty > 0)) throw new Stop('Enter issue quantity > 0.');
  if (tool.quantity == null) throw new Stop(`${tool.name} has no stock quantity yet. Use Stock In first.`, 409);
  const date = day(body.issueDate);
  const isTransfer = body.transferToStoreId !== undefined;
  const dest = text(body.transferToStoreId) || null;
  const site = text(body.issuedSite);
  const person = text(body.issuedPerson);
  if (isTransfer && dest === (tool.orgNodeId ?? null)) throw new Stop('Choose a different store to transfer to.');
  if (!isTransfer && !site) throw new Stop('Enter the site it is issued to.');
  await roomFor(tx, tool, qty, 'Not enough stock');

  const picks = (Array.isArray(body.batchAllocations) ? body.batchAllocations : [])
    .map((a: any) => ({ id: text(a?.batchId), n: r3(num(a?.qty, 'Batch quantity')) }))
    .filter((a: { n: number }) => a.n > 0);
  let allocations: FifoIssueAllocation[] = [];
  if (picks.length) {
    if (Math.abs(picks.reduce((s: number, a: { n: number }) => s + a.n, 0) - qty) > 0.0005) throw new Stop('The batch quantities do not add up to the quantity to issue.');
    for (const p of picks) {
      const b = openBatches(L, tool.id).find((x) => x.id === p.id);
      if (!b) throw new Stop('A chosen batch is empty or gone. Close this window and try again.', 409);
      if (p.n > b.qtyRemaining + 0.0005) throw new Stop(`The batch of ${b.receivedDate} only has ${b.qtyRemaining} left.`, 409);
      allocations.push(takeFrom(b, p.n));
    }
  } else allocations = takeFifo(L, tool.id, qty, tool.rate ?? 0);

  const purpose = text(body.purpose);
  if (isTransfer) return { issueLog: await transfer(L, tx, tool, dest, allocations, date, purpose, person), transferred: true };
  await moveStock(tx, tool, -qty);
  const log: FifoIssueLog = {
    id: newId('iss'),
    toolId: tool.id,
    itemName: tool.name,
    unit: tool.unit,
    issueDate: date,
    issuedTo: [site, person].filter(Boolean).join(' · '),
    issuedSite: site,
    issuedPerson: person,
    purpose,
    totalQty: 0,
    totalFifoCost: 0,
    avgFifoRate: 0,
    allocations,
    createdAt: new Date().toISOString(),
    createdBy: L.actor,
  };
  recost(log);
  L.issues.push(log);
  audit(L, 'STOCK_OUT', tool.name, `Issued -${qty} ${tool.unit || 'units'} to ${log.issuedTo} (Cost: Nu. ${log.totalFifoCost}${purpose ? `, Purpose: ${purpose}` : ''})`);
  return { issueLog: log };
}

async function returnUsed(L: Ledger, tx: Tx, body: any) {
  const log = L.issues.find((i) => i.id === text(body.issueId));
  if (!log) throw new Stop('Issued record not found.', 404);
  if (log.transfer) throw new Stop('This was a store transfer. Transfer it back with Stock Out.', 409);
  const tool = await mustFind(tx, log.toolId);
  const left = r3(log.totalQty - (log.returnedQty ?? 0));
  const qty = r3(num(body.returnQty, 'Return quantity'));
  if (!(qty > 0) || qty > left + 0.0005) throw new Stop(`Enter a return quantity between 0 and ${left}.`);
  const date = day(body.returnDate);
  const cond = condition(body.condition);
  const remarks = text(body.remarks);
  const originalRate = blank(body.originalRate) ? log.avgFifoRate : num(body.originalRate, 'Item price');
  const depreciationPct = Math.min(100, num(body.depreciationPct, 'Depreciation'));
  const depreciationPerUnit = r2(originalRate * (depreciationPct / 100));
  const rate = Math.max(0, r2(originalRate - depreciationPerUnit));
  const site = log.issuedSite || log.issuedTo || 'Site';

  if (log.lineId) {
    // Issued against a requisition: record it as that requisition's return too.
    if (!Number.isInteger(qty)) throw new Stop('This was issued on a requisition, so the return must be a whole number.');
    const line = await tx.workDistributionGroupTool.findUnique({ where: { id: log.lineId } });
    if (!line) throw new Stop('The requisition for this issue is gone. Close this window and try again.', 409);
    const quantityReturned = line.quantityReturned + qty;
    const used = Math.max(0, (issuedQuantity(line) ?? 0) - quantityReturned);
    await tx.workDistributionGroupTool.update({ where: { id: line.id }, data: { returned: true, quantityReturned, stockDeducted: used } });
    if (tool.quantity != null) await tx.toolEquipment.update({ where: { id: tool.id }, data: { quantity: { decrement: used - line.stockDeducted } } });
  } else await moveStock(tx, tool, qty);

  const batch = makeBatch(L, tool, {
    qty,
    baseRate: rate,
    receivedDate: date,
    supplier: `Returned (Used) · ${site}`,
    invoiceNo: `RET (${cond})${remarks ? ` - ${remarks}` : ''}`,
    isUsedReturn: true,
    condition: cond,
    depreciationPct,
    depreciationPerUnit,
    originalRate,
    returnedFromSite: site,
  });
  const entry: FifoIssueReturn = {
    id: newId('ret'),
    returnDate: date,
    qtyReturned: qty,
    condition: cond,
    originalRate,
    depreciationPct,
    // What the site bears: what it was charged for these, less what they are worth now.
    depreciationAmount: r2(qty * (originalRate - rate)),
    depreciatedUnitRate: rate,
    returnValue: r2(qty * rate),
    remarks,
    batchId: batch.id,
    recordedBy: L.actor,
  };
  log.returnedQty = r3((log.returnedQty ?? 0) + qty);
  log.returns = [...(log.returns ?? []), entry];
  audit(L, 'STOCK_RETURN', tool.name, `Returned +${qty} ${tool.unit || 'units'} from ${site} (${cond}), Nu. ${originalRate} → Nu. ${rate}/unit (${depreciationPct}% depreciation = Nu. ${entry.depreciationAmount})`);

  const store = body.returnStoreId === undefined ? tool.orgNodeId ?? null : text(body.returnStoreId) || null;
  if (store !== (tool.orgNodeId ?? null)) {
    if ((await mustFind(tx, tool.id)).quantity == null) throw new Stop('This item has no stock quantity, so it can only go back to its own store.');
    await transfer(L, tx, tool, store, [takeFrom(batch, qty)], date, `Returned from ${site}`, '');
  }
  return { batch, returnEntry: entry };
}

async function freshCode(tx: Tx, wanted: string, name: string, exceptId?: string) {
  const code = wanted.toUpperCase();
  if (!code) return generateItemCode(name);
  const clash = await tx.toolEquipment.findFirst({ where: { code, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
  if (clash) throw new Stop(`Code ${code} is already used by "${clash.name}".`, 409);
  return code;
}

async function addItem(L: Ledger, tx: Tx, body: any) {
  const name = text(body.name);
  if (!name) throw new Stop('Item name is required.');
  const orgNodeId = text(body.orgNodeId) || null;
  const specification = text(body.specification) || null;
  const same = (await tx.toolEquipment.findMany({ where: { orgNodeId, active: true } })).find((x) => itemKey(x.name, x.specification) === itemKey(name, specification));
  if (same) throw new Stop(`${same.name} is already in this store (${same.code ?? 'no code'}). Use Stock In to add to it.`, 409);
  const item = await tx.toolEquipment.create({
    data: {
      name,
      specification,
      orgNodeId,
      code: await freshCode(tx, text(body.code), name),
      unit: text(body.unit) || null,
      rate: optional(body.rate, 'Rate'),
      minStock: optional(body.minStock, 'Low stock alert'),
      quantity: num(body.quantity, 'Quantity'),
      order: await tx.toolEquipment.count(),
    },
  });
  audit(L, 'ITEM_ADDED', name, `New item ${item.code} (Qty: ${item.quantity}, Rate: Nu. ${item.rate ?? 0})`);
  return { item };
}

async function editItem(L: Ledger, tx: Tx, body: any) {
  const t = await mustFind(tx, text(body.id));
  const name = text(body.name) || t.name;
  const quantity = blank(body.quantity) ? t.quantity : r3(num(body.quantity, 'Quantity'));
  if (quantity != null) {
    const { claimed } = await held(tx, t.id);
    if (quantity < claimed && quantity !== t.quantity) throw new Stop(`Requisitions are holding ${claimed} ${t.unit || 'units'} of this, so the quantity can't be less.`, 409);
  }
  const rate = body.rate === undefined ? t.rate : optional(body.rate, 'Rate');
  await tx.toolEquipment.update({
    where: { id: t.id },
    data: {
      name,
      quantity,
      rate,
      code: body.code === undefined || !text(body.code) ? t.code : await freshCode(tx, text(body.code), name, t.id),
      unit: body.unit === undefined ? t.unit : text(body.unit) || null,
      specification: body.specification === undefined ? t.specification : text(body.specification) || null,
      minStock: body.minStock === undefined ? t.minStock : optional(body.minStock, 'Low stock alert'),
      orgNodeId: body.orgNodeId === undefined ? t.orgNodeId : text(body.orgNodeId) || null,
    },
  });
  audit(L, 'ITEM_EDITED', name, `Item updated: Qty ${t.quantity ?? '—'} → ${quantity ?? '—'}, Rate Nu. ${t.rate ?? 0} → Nu. ${rate ?? 0}`);
  return {};
}

async function deleteItem(L: Ledger, tx: Tx, body: any) {
  const t = await mustFind(tx, text(body.id));
  const { claimed } = await held(tx, t.id);
  if (claimed > 0) throw new Stop(`${t.name} still has open requisitions (${claimed} ${t.unit || 'units'}). Close them first.`, 409);
  await tx.toolEquipment.update({ where: { id: t.id }, data: { active: false } });
  audit(L, 'ITEM_DELETED', t.name, `Item switched off in the store (${t.code ?? 'no code'})`);
  return {};
}

/** Who took it and why, for an issue made on a requisition. */
async function lineNote(L: Ledger, _tx: Tx, body: any) {
  const log = L.issues.find((i) => i.lineId === text(body.lineId));
  if (!log) throw new Stop('This requisition has not been issued.', 404);
  if (body.issuedSite !== undefined) log.issuedSite = text(body.issuedSite) || log.issuedSite;
  if (body.issuedPerson !== undefined) log.issuedPerson = text(body.issuedPerson);
  if (body.purpose !== undefined) log.purpose = text(body.purpose);
  log.issuedTo = [log.issuedSite, log.issuedPerson].filter(Boolean).join(' · ') || log.issuedTo;
  return { issueLog: log };
}

const ACTIONS: Record<string, { run: (L: Ledger, tx: Tx, body: any) => Promise<object>; masterData?: boolean }> = {
  ADD_BATCH: { run: addBatch },
  EDIT_BATCH: { run: editBatch },
  DELETE_BATCH: { run: deleteBatch },
  ISSUE_FIFO: { run: stockOut },
  RETURN_USED: { run: returnUsed },
  LINE_NOTE: { run: lineNote },
  // Items belong to Master Data, which only the store head changes.
  ADD_ITEM: { run: addItem, masterData: true },
  EDIT_ITEM: { run: editItem, masterData: true },
  DELETE_ITEM: { run: deleteItem, masterData: true },
};

/** Batches, issues and activity of the Store Section. Store head (or Director). */
export async function GET() {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();
  await withLedger(null, s.user.name || 'Store');
  const ledger = await readLedger();
  // Stock of the old Safety Store isn't this section's any more (VCSC-2); its history stays.
  const nodes = await oldSafetyNodeIds();
  if (nodes.length) {
    const moved = new Set((await prisma.toolEquipment.findMany({ where: { orgNodeId: { in: nodes } }, select: { id: true } })).map((t) => t.id));
    ledger.batches = ledger.batches.filter((b) => !moved.has(b.toolId));
  }
  return NextResponse.json(ledger);
}

export async function POST(req: NextRequest) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();
  const body = await req.json().catch(() => ({}));
  const action = Object.prototype.hasOwnProperty.call(ACTIONS, String(body?.action)) ? ACTIONS[body.action] : undefined;
  if (!action) return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  if (action.masterData && !(await canManageStoreProcurementMasterData({ id: s.user.id }))) {
    return NextResponse.json({ error: 'Only the Store & Procurement Section head can change items — not even Admin or Director.' }, { status: 403 });
  }
  try {
    const result = await withLedger(null, s.user.name || 'Store', (L, tx) => action.run(L, tx, body));
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    if (e instanceof Stop) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
