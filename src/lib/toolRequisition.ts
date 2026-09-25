// Quantity/cost rules for a Work Distribution tool requisition
// (WorkDistributionGroupTool). Pure functions only — safe to import from
// client components.

export type ToolRequisitionQty = {
  quantityRequested: number;
  issued: boolean;
  quantityIssued: number | null;
  returned: boolean;
  quantityReturned: number;
};

export type ToolRequisitionStatus = 'REQUESTED' | 'ISSUED' | 'RETURNED';

/** null while awaiting issue. Pre-workflow rows (issued, quantityIssued null) were taken in full. */
export function issuedQuantity(t: ToolRequisitionQty): number | null {
  if (!t.issued) return null;
  return t.quantityIssued ?? t.quantityRequested;
}

/** What actually gets costed: issued minus returned, 0 until issued. */
export function usedQuantity(t: ToolRequisitionQty): number {
  const issued = issuedQuantity(t);
  return issued == null ? 0 : Math.max(issued - t.quantityReturned, 0);
}

/** How much of the tool's stock this row holds right now. */
export function claimedQuantity(t: ToolRequisitionQty): number {
  if (t.returned) return 0;
  return issuedQuantity(t) ?? t.quantityRequested;
}

export function toolCost(t: ToolRequisitionQty & { rate: number | null }): number | null {
  if (t.rate == null) return null;
  return usedQuantity(t) * t.rate;
}

export function requisitionStatus(t: ToolRequisitionQty): ToolRequisitionStatus {
  if (t.returned) return 'RETURNED';
  return t.issued ? 'ISSUED' : 'REQUESTED';
}
