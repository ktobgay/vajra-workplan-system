// Accounts & Imprest records. Safe on the client.

export type ImprestEntry = {
  id: string;
  monthKey: string; // YYYY-MM, always the month of `date`
  entryType: 'PAYMENT' | 'CASH_RECEIVED';
  expenses: string;
  ledgerHead: string;
  narration: string;
  date: string; // YYYY-MM-DD
  invoiceNo: string;
  section: string;
  amountReceived: number;
  payment: number;
  remarks: string;
  category: string;
  /** /api/accounts/bill-file/<id>.jpg or .pdf */
  billUrl?: string;
  billFileName?: string;
  createdAt: string;
  createdBy: string;
};

export type ImprestMonthMeta = {
  monthKey: string;
  /** null = carry the previous month's closing balance forward. */
  openingBalance: number | null;
  projectName: string;
  formCode: string;
  preparedBy: string;
  verifiedBy: string;
  checkedBy: string;
  approvedBy: string;
};

export type ImprestRequisitionItem = {
  id: string;
  itemName?: string;
  qty?: number;
  unit?: string;
  rate?: number;
  expenses: string;
  ledgerHead: string;
  description: string;
  estimatedAmount: number;
  remarks: string;
};

export type ImprestRequisition = {
  id: string;
  reqNo: string;
  reqDate: string;
  projectName: string;
  section: string;
  requestedBy: string;
  designation: string;
  urgency: 'Normal' | 'Urgent' | 'Emergency';
  paymentMode: 'Cash Imprest' | 'Bank Transfer' | 'Cheque';
  purpose: string;
  items: ImprestRequisitionItem[];
  totalAmount: number;
  preparedBy: string;
  checkedBy: string;
  approvedBy: string;
  status: 'Draft' | 'Submitted' | 'Approved';
  createdAt: string;
  updatedAt: string;
};

export type ImprestLedgerData = {
  entries: ImprestEntry[];
  monthMeta: Record<string, ImprestMonthMeta>;
  requisitions: ImprestRequisition[];
};

export type ImprestDefaults = { projectName: string; formCode: string; section: string };

export const emptyLedger = (): ImprestLedgerData => ({ entries: [], monthMeta: {}, requisitions: [] });

/** A month's opening balance: the one set for it, else everything carried forward from before. */
export function openingBalanceOf(ledger: ImprestLedgerData, monthKey: string): number {
  const set = ledger.monthMeta[monthKey]?.openingBalance;
  return set ?? carriedForward(ledger, monthKey);
}

export function carriedForward(ledger: ImprestLedgerData, monthKey: string): number {
  // The latest earlier month whose opening was typed in, plus every movement since.
  const from = Object.values(ledger.monthMeta)
    .filter((m) => m.monthKey < monthKey && m.openingBalance != null)
    .sort((a, b) => b.monthKey.localeCompare(a.monthKey))[0];
  const moved = ledger.entries
    .filter((e) => e.monthKey < monthKey && (!from || e.monthKey >= from.monthKey))
    .reduce((s, e) => s + e.amountReceived - e.payment, from?.openingBalance ?? 0);
  return Math.round(moved * 100) / 100;
}
