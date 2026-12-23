import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { cleanValue, compareSheet, DATE_FIELDS, FIELDS_FOR, isDriveId, photoState, SHEET_SITE, tidy, type SheetEmployee, type SyncField, type SyncKind, type SystemPerson } from '@/lib/employeeSheet';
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

/** Asks the sheet's Apps Script (see integrations/employee-sheet). A string is an error message. */
async function askSheet(extra: Record<string, string> = {}): Promise<any> {
  const url = process.env.EMPLOYEE_SHEET_URL?.trim();
  const key = process.env.EMPLOYEE_SHEET_KEY?.trim();
  if (!url || !key) return 'The employee sheet isn’t connected yet. EMPLOYEE_SHEET_URL and EMPLOYEE_SHEET_KEY have to be set on the server.';
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, ...extra }), // in the body, so it never shows up in a web address
      cache: 'no-store',
      signal: AbortSignal.timeout(45_000),
    });
    return await res.json();
  } catch {
    return 'Could not read the employee sheet. Check that the Apps Script is deployed with access “Anyone”, then try again.';
  }
}

const MAX_PHOTO = 3 * 1024 * 1024;
/** One half photo from the sheet's Drive, or an error message. */
async function readPhoto(fileId: string): Promise<{ image: Buffer; mime: string } | string> {
  const data = await askSheet({ photo: fileId });
  if (typeof data === 'string') return data;
  if (data?.error) return String(data.error).slice(0, 200);
  const mime = String(data?.mime ?? '');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime) || typeof data?.data !== 'string') {
    return 'The Apps Script is older and can’t send photos yet; update it (see Master Data → Employee Sheet).';
  }
  const image = Buffer.from(data.data, 'base64');
  if (image.length === 0 || image.length > MAX_PHOTO) return 'The photo is too big.';
  return { image, mime };
}

/** Reads the sheet. A string is an error message. */
async function readSheet(): Promise<SheetEmployee[] | string> {
  const data = await askSheet();
  if (typeof data === 'string') return data;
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
    maritalStatus: s(e?.maritalStatus),
    joiningDate: s(e?.joiningDate),
    gender: s(e?.gender),
    dateOfBirth: s(e?.dateOfBirth),
    educationLevel: s(e?.educationLevel),
    personalEmail: s(e?.personalEmail),
    village: s(e?.village),
    gewog: s(e?.gewog),
    dzongkhag: s(e?.dzongkhag),
    houseNumber: s(e?.houseNumber),
    thramNumber: s(e?.thramNumber),
    emergencyName: s(e?.emergencyName),
    emergencyRelation: s(e?.emergencyRelation),
    emergencyPhone: s(e?.emergencyPhone),
    photoFileId: s(e?.photoFileId),
  }));
}

/** A stored value as the sheet sync compares it (dates as 'YYYY-MM-DD'). */
function shown(v: unknown): string {
  return v instanceof Date ? v.toISOString().slice(0, 10) : tidy(v);
}

/** What the sheet would change. Saves nothing. */
export async function GET() {
  const refused = await refuse();
  if (refused) return refused;
  const sheet = await readSheet();
  if (typeof sheet === 'string') return fail(sheet, 502);

  const fieldsOf = (kind: SyncKind) => Object.fromEntries(FIELDS_FOR[kind].map((f) => [f, true])) as Record<string, true>;
  const base = { id: true, eid: true, active: true } as const;
  const [users, workers, drivers, photos] = await Promise.all([
    prisma.user.findMany({ where: { isManagement: true }, orderBy: { name: 'asc' }, select: { ...base, ...fieldsOf('USER'), name: true, designation: true } }),
    prisma.worker.findMany({ orderBy: { name: 'asc' }, select: { ...base, ...fieldsOf('WORKER'), name: true, designation: true } }),
    prisma.driverVehicle.findMany({ orderBy: { driverName: 'asc' }, select: { ...base, ...fieldsOf('DRIVER'), driverName: true, vehicle: true } }),
    prisma.personPhoto.findMany({ select: { kind: true, subjectId: true, sourceId: true } }),
  ]);
  const photoOf = new Map(photos.map((p) => [`${p.kind}:${p.subjectId}`, p]));
  // Every synced field as text, dates as 'YYYY-MM-DD'.
  const asText = (kind: SyncKind, r: Record<string, unknown>) => ({
    ...Object.fromEntries(FIELDS_FOR[kind].map((f) => [f, shown(r[f]) || null])),
    photo: photoState(photoOf.get(`${kind}:${r.id}`)),
  });
  const people: SystemPerson[] = [
    ...users.map((u: any) => ({ kind: 'USER' as const, id: u.id, eid: u.eid, active: u.active, name: u.name, detail: u.designation || 'Staff', ...asText('USER', u) })),
    ...workers.map((w: any) => ({ kind: 'WORKER' as const, id: w.id, eid: w.eid, active: w.active, name: w.name, detail: w.designation, ...asText('WORKER', w) })),
    ...drivers.map((d: any) => ({ kind: 'DRIVER' as const, id: d.id, eid: d.eid, active: d.active, name: d.driverName, detail: d.vehicle || 'Driver', ...asText('DRIVER', d) })),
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
  const photoErrors: string[] = [];
  const photoChanges = body.changes.filter((c: any) => c?.field === 'photo');
  // A few at a time: each photo is a round trip to Google Drive.
  for (let i = 0; i < photoChanges.length; i += 4) {
    const results = await Promise.all(photoChanges.slice(i, i + 4).map(savePhoto));
    for (const r of results) {
      if (r === true) saved++;
      else if (r === false) skipped++;
      else photoErrors.push(r);
    }
  }
  for (const c of body.changes) {
    if (c?.field === 'photo') continue;
    const field = c?.field as SyncField;
    const to = FIELDS_FOR[c?.kind as SyncKind]?.includes(field) ? cleanValue(field, c.to) : '';
    const table = (c?.kind === 'USER' ? prisma.user : c?.kind === 'WORKER' ? prisma.worker : prisma.driverVehicle) as any;
    const now = to && typeof c.id === 'string' ? await table.findUnique({ where: { id: c.id }, select: { [field]: true } }) : null;
    if (!now || (shown(now[field]) || null) !== (c.from || null)) {
      skipped++;
      continue;
    }
    await table.update({ where: { id: c.id }, data: { [field]: DATE_FIELDS.includes(field) ? new Date(`${to}T00:00:00.000Z`) : to } });
    saved++;
  }
  return NextResponse.json({ saved, skipped, photoErrors: photoErrors.slice(0, 20) });
}

/** true = saved, false = skipped (changed here since the check), string = what went wrong. */
async function savePhoto(c: any): Promise<boolean | string> {
  const kind = c?.kind as SyncKind;
  const to = String(c?.to ?? '');
  if (!['USER', 'WORKER', 'DRIVER'].includes(kind) || typeof c?.id !== 'string' || !isDriveId(to)) return false;
  const table = (kind === 'USER' ? prisma.user : kind === 'WORKER' ? prisma.worker : prisma.driverVehicle) as any;
  const person = await table.findUnique({ where: { id: c.id }, select: kind === 'DRIVER' ? { driverName: true } : { name: true } });
  const now = await prisma.personPhoto.findUnique({ where: { kind_subjectId: { kind, subjectId: c.id } }, select: { sourceId: true } });
  if (!person || photoState(now ?? undefined) !== (c.from || null)) return false;
  const got = await readPhoto(to);
  if (typeof got === 'string') return `${person.name ?? person.driverName}: ${got}`;
  await prisma.personPhoto.upsert({
    where: { kind_subjectId: { kind, subjectId: c.id } },
    create: { kind, subjectId: c.id, image: got.image, mime: got.mime, sourceId: to },
    update: { image: got.image, mime: got.mime, sourceId: to },
  });
  return true;
}
