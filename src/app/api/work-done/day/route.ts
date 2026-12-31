import { NextResponse } from 'next/server';
import { dayRecord, workDoneSession } from '@/lib/workDone';

/** ?dist=<work distribution>: the measurements for its day-end entry. */
export async function GET(req: Request) {
  const s = await workDoneSession();
  if (s.error) return s.error;
  return NextResponse.json(await dayRecord(new URL(req.url).searchParams.get('dist') ?? '', s.user, s.manage));
}
