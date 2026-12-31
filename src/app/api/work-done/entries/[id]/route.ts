import { answer } from '@/lib/safetyStore';
import { checkEntry, deleteEntry, saveEntry, workDoneSession } from '@/lib/workDone';

/** { checked } to check or undo it; otherwise the changed measurement. */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const s = await workDoneSession();
  if (s.error) return s.error;
  const body = (await req.json().catch(() => null)) ?? {};
  return answer(() => (typeof body.checked === 'boolean' ? checkEntry(params.id, body.checked, s.user, s.manage) : saveEntry(params.id, body, s.user)));
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const s = await workDoneSession();
  if (s.error) return s.error;
  return answer(() => deleteEntry(params.id, s.user));
}
