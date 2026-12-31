import { answer } from '@/lib/safetyStore';
import { addBoqItems, workDoneSession } from '@/lib/workDone';

/** Adds one or many BOQ items: { projectId, items: [{ heading, itemNo, description, unit, quantity, rate }] } */
export async function POST(req: Request) {
  const s = await workDoneSession('manage');
  if (s.error) return s.error;
  const body = await req.json().catch(() => ({}));
  return answer(() => addBoqItems(body));
}
