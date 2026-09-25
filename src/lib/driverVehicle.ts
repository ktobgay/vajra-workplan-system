// The Driver & Vehicle master list belongs to the Mechanical unit — it's
// offered as Mechanical's own manpower and as requisitionable "from
// Mechanical" in the Work Plan. Resolved by name, same fragility as the
// other name-based lookups in src/lib/org.ts. Pure — safe for client code.
export const DRIVER_OWNER_UNIT_NAME = 'Mechanical';

// A driver picked as Agenda 2 "Manpower Required" is stored as a plain text
// line like the manpower-type lines, but with this prefix and no "(count)",
// so Work Distribution can tell it apart from a worker designation.
const DRIVER_LINE_PREFIX = 'Driver & Vehicle: ';

export function driverVehicleLabel(dv: { driverName: string; vehicle: string | null }): string {
  return dv.vehicle ? `${dv.driverName} (${dv.vehicle})` : dv.driverName;
}

export function driverManpowerLine(label: string): string {
  return `${DRIVER_LINE_PREFIX}${label}`;
}

export function isDriverManpowerLine(line: string): boolean {
  return line.startsWith(DRIVER_LINE_PREFIX);
}

export function driverLabelFromLine(line: string): string {
  return line.slice(DRIVER_LINE_PREFIX.length).trim();
}
