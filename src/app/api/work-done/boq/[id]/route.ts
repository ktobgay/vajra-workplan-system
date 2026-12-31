import { answer } from '@/lib/safetyStore';
import { deleteBoqItem, editBoqItem, workDoneSession } from '@/lib/workDone';

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const s = await workDoneSession('manage');
  if (s.error) return s.error;
  const body = await req.json().catch(() => ({}));
  return answer(() => editBoqItem(params.id, body ?? {}));
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const s = await workDoneSession('manage');
  if (s.error) return s.error;
  return answer(() => deleteBoqItem(params.id));
}
