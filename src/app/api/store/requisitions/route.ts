import { NextResponse } from 'next/server';
import { notStore, storeSession } from '@/lib/storeAccess';
import { deleteRequisitionLines } from '@/lib/storeRequisitionDelete';

/** Store head deletes several requisition lines at once (e.g. everything for one site) — body { ids: string[] }. */
export async function DELETE(req: Request) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();
  const body = await req.json().catch(() => ({}));
  const ids = Array.isArray(body.ids) ? body.ids.filter((v: unknown): v is string => typeof v === 'string') : [];
  if (ids.length === 0) return NextResponse.json({ error: 'Nothing to delete.' }, { status: 400 });
  const deleted = await deleteRequisitionLines(ids, s.user.name);
  return NextResponse.json({ ok: true, deleted });
}
