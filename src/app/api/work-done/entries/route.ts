import { answer } from '@/lib/safetyStore';
import { saveEntry, workDoneSession } from '@/lib/workDone';

/** { groupId, work, boqItemId, lines, machineryCost, remarks } */
export async function POST(req: Request) {
  const s = await workDoneSession();
  if (s.error) return s.error;
  const body = await req.json().catch(() => ({}));
  return answer(() => saveEntry(null, body, s.user));
}
