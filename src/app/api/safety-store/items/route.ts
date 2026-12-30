import { addItem, answer, safetySession } from '@/lib/safetyStore';

export async function POST(req: Request) {
  const s = await safetySession();
  if (s.error) return s.error;
  const body = await req.json().catch(() => ({}));
  return answer(() => addItem(body));
}
