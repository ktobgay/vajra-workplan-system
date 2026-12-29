import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { parseDay } from '@/lib/storeAccess';
import { accountsSession, billIdOf, changeImprest, imprestDefaults, readImprest } from '@/lib/imprest';
import type { ImprestEntry, ImprestLedgerData, ImprestRequisition, ImprestRequisitionItem } from '@/lib/imprestTypes';

export const dynamic = 'force-dynamic';

class Stop extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const text = (v: unknown, max = 2000) => String(v ?? '').trim().slice(0, max);
const newId = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const r2 = (n: number) => Math.round(n * 100) / 100;
/** A number of 0 or more; anything else counts as 0. */
const amount = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) && n > 0 ? r2(n) : 0;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], fallback: T) => (list.includes(v as T) ? (v as T) : fallback);

type Bill = { billUrl?: string; billFileName?: string };

/** Only a bill uploaded here can be attached, never another address. */
async function billFrom(tx: Prisma.TransactionClient, body: any): Promise<Bill> {
  if (!body.billUrl) return { billUrl: undefined, billFileName: undefined };
  const id = billIdOf(body.billUrl);
  if (!id || !(await tx.imprestBill.findUnique({ where: { id }, select: { id: true } }))) throw new Stop('That bill could not be found. Attach it again.');
  return { billUrl: String(body.billUrl), billFileName: text(body.billFileName, 200) || 'bill' };
}

function entryFields(body: any) {
  const cash = body.entryType === 'CASH_RECEIVED';
  const date = String(body.date ?? '').slice(0, 10);
  if (!parseDay(date)) throw new Stop('Enter the date.');
  const amountReceived = cash ? amount(body.amountReceived) : 0;
  const payment = cash ? 0 : amount(body.payment);
  if (cash && !amountReceived) throw new Stop('Amount Received must be greater than 0.');
  if (!cash && !payment) throw new Stop('Payment amount must be greater than 0.');
  return {
    monthKey: date.slice(0, 7),
    entryType: cash ? ('CASH_RECEIVED' as const) : ('PAYMENT' as const),
    expenses: cash ? '' : text(body.expenses, 200),
    ledgerHead: text(body.ledgerHead, 200) || (cash ? 'Cash Received' : ''),
    narration: text(body.narration),
    date,
    invoiceNo: text(body.invoiceNo, 100),
    section: text(body.section, 200),
    amountReceived,
    payment,
    remarks: text(body.remarks),
    category: text(body.category, 200),
  };
}

function requisition(ledger: ImprestLedgerData, body: any, by: string): ImprestRequisition {
  const items: ImprestRequisitionItem[] = (Array.isArray(body.items) ? body.items : [])
    .slice(0, 200)
    .map((it: any) => {
      const qty = amount(it?.qty);
      const rate = amount(it?.rate);
      return {
        id: text(it?.id, 60) || newId('rit'),
        itemName: text(it?.itemName, 300),
        qty,
        unit: text(it?.unit, 40),
        rate,
        expenses: text(it?.expenses, 200),
        ledgerHead: text(it?.ledgerHead, 200),
        description: text(it?.description),
        estimatedAmount: amount(it?.estimatedAmount) || r2(qty * rate),
        remarks: text(it?.remarks),
      };
    })
    .filter((it: ImprestRequisitionItem) => it.itemName || it.description);
  if (!items.length) throw new Stop('Add at least one requisition item.');
  const now = new Date().toISOString();
  const reqDate = String(body.reqDate ?? '').slice(0, 10);
  if (!parseDay(reqDate)) throw new Stop('Enter the requisition date.');
  const i = ledger.requisitions.findIndex((r) => r.id === text(body.id));
  let reqNo = text(body.reqNo, 60);
  // Two forms opened at the same time would otherwise get the same number.
  const taken = (no: string) => ledger.requisitions.some((r, j) => j !== i && r.reqNo === no);
  if (!reqNo || (i < 0 && taken(reqNo))) {
    const prefix = `REQ-${reqDate.slice(0, 7)}-`;
    let n = ledger.requisitions.length + 1;
    do reqNo = `${prefix}${String(n++).padStart(3, '0')}`;
    while (taken(reqNo));
  }
  const record: ImprestRequisition = {
    id: i >= 0 ? ledger.requisitions[i].id : newId('req'),
    reqNo,
    reqDate,
    projectName: text(body.projectName, 300) || imprestDefaults().projectName,
    section: text(body.section, 200),
    requestedBy: text(body.requestedBy, 200) || by,
    designation: text(body.designation, 200),
    urgency: oneOf(body.urgency, ['Normal', 'Urgent', 'Emergency'] as const, 'Normal'),
    paymentMode: oneOf(body.paymentMode, ['Cash Imprest', 'Bank Transfer', 'Cheque'] as const, 'Cash Imprest'),
    purpose: text(body.purpose),
    items,
    totalAmount: r2(items.reduce((s, it) => s + it.estimatedAmount, 0)),
    preparedBy: text(body.preparedBy, 200) || by,
    checkedBy: text(body.checkedBy, 200),
    approvedBy: text(body.approvedBy, 200),
    status: oneOf(body.status, ['Draft', 'Submitted', 'Approved'] as const, 'Submitted'),
    createdAt: i >= 0 ? ledger.requisitions[i].createdAt : now,
    updatedAt: now,
  };
  if (i >= 0) ledger.requisitions[i] = record;
  else ledger.requisitions.unshift(record);
  return record;
}

export async function GET() {
  const s = await accountsSession();
  if ('error' in s) return s.error;
  return NextResponse.json({ ledger: await readImprest(), defaults: imprestDefaults(), me: s.user.name });
}

export async function POST(req: NextRequest) {
  const s = await accountsSession();
  if ('error' in s) return s.error;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Nothing to save.' }, { status: 400 });

  try {
    const { ledger, result } = await changeImprest(s.user.name, async (l, tx) => {
      const at = () => {
        const i = l.entries.findIndex((e) => e.id === String(body.id ?? ''));
        if (i < 0) throw new Stop('Entry not found. It may have been deleted.', 404);
        return i;
      };
      switch (body.action) {
        case 'ADD_ENTRY': {
          const entry: ImprestEntry = { id: newId('imp'), ...entryFields(body), ...(await billFrom(tx, body)), createdAt: new Date().toISOString(), createdBy: s.user.name };
          l.entries.push(entry);
          return { entry };
        }
        case 'EDIT_ENTRY': {
          const i = at();
          l.entries[i] = { ...l.entries[i], ...entryFields(body), ...(await billFrom(tx, body)) };
          return { entry: l.entries[i] };
        }
        case 'ATTACH_BILL': {
          const i = at();
          l.entries[i] = { ...l.entries[i], ...(await billFrom(tx, body)) };
          return { entry: l.entries[i] };
        }
        case 'DELETE_ENTRY': {
          l.entries.splice(at(), 1);
          return {};
        }
        case 'SAVE_MONTH_META': {
          const monthKey = String(body.monthKey ?? '');
          if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) throw new Stop('Choose the month.');
          const opening = body.openingBalance === null || body.openingBalance === '' ? null : Number(body.openingBalance);
          if (opening !== null && !Number.isFinite(opening)) throw new Stop('Opening balance must be a number.');
          const d = imprestDefaults();
          l.monthMeta[monthKey] = {
            monthKey,
            openingBalance: opening === null ? null : r2(opening),
            projectName: text(body.projectName, 300) || d.projectName,
            formCode: text(body.formCode, 200) || d.formCode,
            preparedBy: text(body.preparedBy, 200),
            verifiedBy: text(body.verifiedBy, 200),
            checkedBy: text(body.checkedBy, 200),
            approvedBy: text(body.approvedBy, 200),
          };
          return { meta: l.monthMeta[monthKey] };
        }
        case 'SAVE_REQUISITION':
          return { requisition: requisition(l, body, s.user.name) };
        case 'DELETE_REQUISITION': {
          const left = l.requisitions.filter((r) => r.id !== String(body.id ?? ''));
          if (left.length === l.requisitions.length) throw new Stop('Requisition not found.', 404);
          l.requisitions = left;
          return {};
        }
        default:
          throw new Stop('Unsupported action');
      }
    });
    return NextResponse.json({ ok: true, ledger, ...result });
  } catch (e) {
    if (e instanceof Stop) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
