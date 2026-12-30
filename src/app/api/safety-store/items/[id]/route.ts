import { answer, deleteItem, editItem, safetySession } from '@/lib/safetyStore';

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const s = await safetySession();
  if (s.error) return s.error;
  const body = await req.json().catch(() => ({}));
  return answer(() => editItem(params.id, body));
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const s = await safetySession();
  if (s.error) return s.error;
  return answer(() => deleteItem(params.id));
}
