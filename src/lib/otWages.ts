/**
 * Overtime is entered in hours. The first block, 5 hours (5–10pm), earns one
 * day's wage; after 10pm every further full 2 hours earns one more. Only
 * completed blocks count: 5h = 1, 7h = 2, 9h = 3; under 5h = 0.
 */
export function otWageUnits(hours: number | null | undefined): number {
  const h = hours ?? 0;
  if (h < 5) return 0;
  return 1 + Math.floor((h - 5) / 2);
}
