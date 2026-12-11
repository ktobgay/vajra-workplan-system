// Section D (Inventory Expense) row labels — shared by the Work Report page
// and the PDF template. Plain constants (no Prisma), so safe in the client bundle.
//
// Mess expenditure: Head Count + Amount (Rate = Amount ÷ Head Count).
// Fuel: one row each for Petrol and Diesel — Litres + Rate (Amount = Litres × Rate).
export const MESS_ITEM = 'Mess expenditure';
export const FUEL_ITEMS = [
  { label: 'Fuel - Petrol', name: 'Petrol' },
  { label: 'Fuel - Diesel', name: 'Diesel' },
] as const;
/** The single "Fuel" row used before Petrol/Diesel were split — still shown if it has an amount. */
export const LEGACY_FUEL_ITEM = 'Fuel';
export const INVENTORY_ITEMS = [MESS_ITEM, ...FUEL_ITEMS.map((f) => f.label)];

export const isFuelItem = (label: string) => FUEL_ITEMS.some((f) => f.label === label);
export const fuelAmount = (litres: number | null | undefined, rate: number | null | undefined) =>
  litres != null && rate != null ? Math.round(litres * rate * 100) / 100 : null;
