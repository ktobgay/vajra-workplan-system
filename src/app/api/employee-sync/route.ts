import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { cleanValue, compareSheet, FIELDS_FOR, SHEET_SITE, tidy, type SheetEmployee, type SyncField, type SyncKind, type SystemPerson } from '@/lib/employeeSheet';
import { currentSite, prisma } from '@/lib/prisma';
import { can, isAdminOrDirectorRole } from '@/lib/access';

export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Admin/Director, and only on the site the sheet belongs to. */
async function refuse() {
  const session = await getServerSession(authOptions);
  if (!session?.user) return fail('Unauthorized', 401);
  const role = (session.user as any).role;
  if (!(await can(session.user as any, 'employeeSync', isAdminOrDirectorRole(role)))) return fail('Only Admin or Director can use the employee sheet.', 403);
  if (currentSite() !== SHEET_SITE) return fail('The employee sheet is only for VCSC-2.', 400);
  return null;
}

/** Reads the sheet through its Apps Script (see integrations/employee-sheet). A string is an error message. */
async function readSheet(): Promise<SheetEmployee[] | string> {
  const url = process.env.EMPLOYEE_SHEET_URL?.trim();
  const key = process.env.EMPLOYEE_SHEET_KEY?.trim();
  if (!url || !key) return 'The employee sheet isn’t connected yet. EMPLOYEE_SHEET_URL and EMPLOYEE_SHEET_KEY have to be set on the server.';
  let data: any;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }), // in the body, so it never shows up in a web address
      cache: 'no-store',
      signal: AbortSignal.timeout(45_000),
    });
    data = await res.json();
  } catch {
    return 'Could not read the employee sheet. Check that the Apps Script is deployed with access “Anyone”, then try again.';
  }
  if (data?.error === 'wrong key') return 'The employee sheet refused the key. EMPLOYEE_SHEET_KEY must be the same as the key in the Apps Script.';
  if (data?.error || !Array.isArray(data?.employees)) {
    return `The employee sheet answered with an error${data?.error ? `: ${String(data.error).slice(0, 200)}` : '.'}`;
  }
  const s = (v: unknown) => String(v ?? '').slice(0, 200);
  return data.employees.map((e: any) => ({
    id: s(e?.id),
    name: s(e?.name),
    designation: s(e?.designation),
    type: s(e?.type),
    status: s(e?.status),
    cid: s(e?.cid),
    tpn: s(e?.tpn),
    bloodGroup: s(e?.bloodGroup),
    mobile: s(e?.mobile),
  }));
}

/** What the sheet would change. Saves nothing. */
export async function GET() {
  const refused = await refuse();
  if (refused) return refused;
  const sheet = await readSheet();
  if (typeof sheet === 'string') return fail(sheet, 502);

  const common = { id: true, eid: true, active: true, bloodGroup: true, phone: true } as const;
  const [users, workers, drivers] = await Promise.all([
    prisma.user.findMany({ where: { isManagement: true }, orderBy: { name: 'asc' }, select: { ...common, name: true, designation: true } }),
    prisma.worker.findMany({ orderBy: { name: 'asc' }, select: { ...common, name: true, designation: true, cidNumber: true, tpn: true } }),
    prisma.driverVehicle.findMany({ orderBy: { driverName: 'asc' }, select: { ...common, driverName: true, vehicle: true, cidNumber: true, tpn: true } }),
  ]);
  const people: SystemPerson[] = [
    ...users.map(({ designation, ...u }) => ({ ...u, kind: 'USER' as const, detail: designation || 'Staff', cidNumber: null, tpn: null })),
    ...workers.map(({ designation, ...w }) => ({ ...w, kind: 'WORKER' as const, detail: designation })),
    ...drivers.map(({ driverName, vehicle, ...d }) => ({ ...d, kind: 'DRIVER' as const, name: driverName, detail: vehicle || 'Driver' })),
  ];
  return NextResponse.json(compareSheet(sheet, people));
}

/**
 * Saves the changes that were ticked: { changes: [{ kind, id, field, from, to }] }.
 * One is skipped if the value was edited here after the sheet was checked.
 */
export async function POST(req: NextRequest) {
  const refused = await refuse();
  if (refused) return refused;
  const body = await req.json().catch(() => null);
  if (!Array.isArray(body?.changes) || body.changes.length === 0 || body.changes.length > 5000) return fail('Nothing to save.', 400);

  let saved = 0;
  let skipped = 0;
  for (const c of body.changes) {
    const field = c?.field as SyncField;
    const to = FIELDS_FOR[c?.kind as SyncKind]?.includes(field) ? cleanValue(field, c.to) : '';
    const table = (c?.kind === 'USER' ? prisma.user : c?.kind === 'WORKER' ? prisma.worker : prisma.driverVehicle) as any;
    const now = to && typeof c.id === 'string' ? await table.findUnique({ where: { id: c.id }, select: { [field]: true } }) : null;
    if (!now || (tidy(now[field]) || null) !== (c.from || null)) {
      skipped++;
      continue;
    }
    await table.update({ where: { id: c.id }, data: { [field]: to } });
    saved++;
  }
  return NextResponse.json({ saved, skipped });
}
