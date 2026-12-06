import { NextResponse } from 'next/server';
import { monthRange, notStore, storeSession } from '@/lib/storeAccess';
import { companyName, issuedRegister, issuedWorkbook, xlsxResponseHeaders } from '@/lib/storeRegisters';

/** Monthly date-wise issued materials as Excel (summary + a sheet per day) — ?month=YYYY-MM. */
export async function GET(req: Request) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();
  const range = monthRange(new URL(req.url).searchParams.get('month'));
  if (!range) return NextResponse.json({ error: 'month (YYYY-MM) is required' }, { status: 400 });
  const label = range.from.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const buf = await issuedWorkbook(await issuedRegister(range.from, range.to), label, await companyName(), s.user.name);
  return new NextResponse(buf as ArrayBuffer, { headers: xlsxResponseHeaders(`Issued-details-${label.replace(' ', '-')}.xlsx`) });
}
