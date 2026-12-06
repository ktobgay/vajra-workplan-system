import { NextResponse } from 'next/server';
import { monthRange, notStore, storeSession } from '@/lib/storeAccess';
import { issuedRegister } from '@/lib/storeRegisters';

/** Materials issued through Work Distribution, day by day — ?month=YYYY-MM. */
export async function GET(req: Request) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();
  const range = monthRange(new URL(req.url).searchParams.get('month'));
  if (!range) return NextResponse.json({ error: 'month (YYYY-MM) is required' }, { status: 400 });
  return NextResponse.json(await issuedRegister(range.from, range.to));
}
