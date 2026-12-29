// Records of the Store Section (FIFO) ledger. Types only — safe on the client.

export type Condition = 'Good' | 'Used' | 'Damaged';

export type FifoBatch = {
  id: string;
  toolId: string;
  itemName: string;
  itemCode: string | null;
  unit: string | null;
  receivedDate: string; // YYYY-MM-DD
  supplier: string;
  invoiceNo?: string;
  qtyReceived: number;
  qtyRemaining: number;
  baseRate: number;
  bstPct: number;
  bstAmount: number;
  transportCharge: number;
  loadingCharge: number;
  unloadingCharge: number;
  landedTotal: number;
  landedUnitRate: number;
  isUsedReturn?: boolean;
  condition?: Condition;
  depreciationPct?: number;
  depreciationPerUnit?: number;
  originalRate?: number;
  returnedFromSite?: string;
  /** The bill line it came from — such a batch only changes with its bill. */
  receiptLineId?: string;
  /** Made by the app: stock from before batches began ('opening'), or a stock count change ('adjust'). */
  auto?: 'opening' | 'adjust';
  createdAt: string;
  createdBy: string;
};

export type FifoIssueReturn = {
  id: string;
  returnDate: string;
  qtyReturned: number;
  condition: Condition;
  originalRate: number;
  depreciationPct: number;
  depreciationAmount: number;
  depreciatedUnitRate: number;
  returnValue: number;
  remarks: string;
  batchId: string;
  recordedBy: string;
};

export type FifoIssueAllocation = {
  /** '' when the stock was never in a batch (costed at the item's rate). */
  batchId: string;
  supplier?: string;
  receivedDate: string;
  qtyTaken: number;
  landedUnitRate: number;
  cost: number;
};

export type FifoIssueLog = {
  id: string;
  toolId: string;
  itemName: string;
  unit: string | null;
  issueDate: string;
  issuedTo: string;
  issuedSite?: string;
  issuedPerson?: string;
  purpose: string;
  totalQty: number;
  totalFifoCost: number;
  avgFifoRate: number;
  returnedQty?: number;
  returns?: FifoIssueReturn[];
  allocations: FifoIssueAllocation[];
  /** The requisition line it belongs to; none for a direct Stock Out. */
  lineId?: string;
  /** Moved to another store — not a site cost. */
  transfer?: boolean;
  createdAt: string;
  createdBy: string;
};

export type StoreAuditEntry = {
  id: string;
  timestamp: string;
  action:
    | 'STOCK_IN'
    | 'STOCK_OUT'
    | 'STOCK_RETURN'
    | 'STOCK_ADJUSTED'
    | 'BATCH_EDITED'
    | 'BATCH_DELETED'
    | 'ITEM_ADDED'
    | 'ITEM_EDITED'
    | 'ITEM_DELETED';
  itemName: string;
  performedBy: string;
  details: string;
};

export type FifoLedger = { batches: FifoBatch[]; issues: FifoIssueLog[]; auditLogs: StoreAuditEntry[] };
