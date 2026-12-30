import { addMovements, answer, safetySession } from '@/lib/safetyStore';

/** Receive into the store, or issue to people: { kind, date, people?, lines: [{ itemId, quantity, rate?, remarks }] } */
export async function POST(req: Request) {
  const s = await safetySession();
  if (s.error) return s.error;
  const body = await req.json().catch(() => ({}));
  return answer(() => addMovements(body, s.user.name));
}
