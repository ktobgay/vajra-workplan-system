import { NextResponse } from 'next/server';
import { notStore, storeSession } from '@/lib/storeAccess';
import { deleteRequisitionLines } from '@/lib/storeRequisitionDelete';

/**
 * Store & Procurement head (or Director) removes a requisition line outright —
 * whatever its status and even if the roster is locked. It disappears from the
 * Requisitions list and the Issued Register, and any quantity already taken off
 * stock on return is put back.
 */
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const s = await storeSession();
  if ('error' in s) return s.error;
  if (!s.isStore) return notStore();
  const n = await deleteRequisitionLines([params.id], s.user.name);
  if (n === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
