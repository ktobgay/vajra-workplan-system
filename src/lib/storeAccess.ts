import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { isStoreProcurementHeadStrict } from '@/lib/org';

/** Session + "is this the Store & Procurement head (or Director)?" for the store registers. */
export async function storeSession() {
  const session = await getServerSession(authOptions);
  if (!session) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const;
  const user = { id: (session.user as any).id as string, systemRole: (session.user as any).role as string, name: session.user?.name ?? '' };
  const isStore = await isStoreProcurementHeadStrict(user);
  return { user, isStore } as const;
}

export const notStore = () =>
  NextResponse.json({ error: 'Only the Store & Procurement Section head (or Director) can do this.' }, { status: 403 });

/** "YYYY-MM" → [first day, first day of next month) in UTC, or null. */
export function monthRange(month: string | null) {
  const m = /^(\d{4})-(\d{2})$/.exec(month ?? '');
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  return { from: new Date(Date.UTC(y, mo, 1)), to: new Date(Date.UTC(y, mo + 1, 1)), y, mo };
}

export function parseDay(s: unknown): Date | null {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}
