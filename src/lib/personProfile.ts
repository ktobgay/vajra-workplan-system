// Server-side cleaning of the profile fields (see personProfileFields.ts).
import { PROFILE_FIELDS } from '@/lib/personProfileFields';

const DATE_KEYS = new Set(PROFILE_FIELDS.filter((f) => f.type === 'date').map((f) => f.key));

/** Profile values from a request body, ready for Prisma; only keys that were sent. */
export function parseProfile(body: Record<string, unknown>): { data: Record<string, any> } | { error: string } {
  const data: Record<string, any> = {};
  for (const f of PROFILE_FIELDS) {
    const v = body[f.key];
    if (v === undefined) continue;
    const s = typeof v === 'string' ? v.trim() : v === null ? '' : String(v).trim();
    if (DATE_KEYS.has(f.key)) {
      if (!s) data[f.key] = null;
      else if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) return { error: `${f.label}: enter a valid date.` };
      else data[f.key] = new Date(`${s}T00:00:00.000Z`);
      continue;
    }
    if (f.type === 'url' && s && (!/^https:\/\/\S+$/i.test(s) || s.length > 1000)) return { error: 'The documents link must be a full https:// web link.' };
    if (f.type === 'email' && s && !/^\S+@\S+\.\S+$/.test(s)) return { error: 'Personal email doesn’t look right.' };
    data[f.key] = s ? s.slice(0, f.type === 'url' ? 1000 : 200) : null;
  }
  return { data };
}

/** Prisma select for every profile field. */
export const profileSelect = Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, true])) as Record<string, true>;
