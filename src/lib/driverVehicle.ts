// The Driver & Vehicle master list belongs to the Mechanical unit: its own
// Work Distribution groups set a Driver & Vehicle directly, every other
// unit's choice is a requisition to Mechanical's head (src/lib/groupDriver.ts).
// Resolved by name, same fragility as the other name-based lookups in
// src/lib/org.ts. Pure — safe for client code.
export const DRIVER_OWNER_UNIT_NAME = 'Mechanical';

export function driverVehicleLabel(dv: { driverName: string; vehicle: string | null }): string {
  return dv.vehicle ? `${dv.driverName} (${dv.vehicle})` : dv.driverName;
}
