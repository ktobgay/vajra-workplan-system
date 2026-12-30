import { answer, deleteMovement, safetySession } from '@/lib/safetyStore';

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const s = await safetySession();
  if (s.error) return s.error;
  return answer(() => deleteMovement(params.id));
}
