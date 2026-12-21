import { prisma, prismaFor } from '@/lib/prisma';
import { FEATURE_KEYS, type AccessMap, type FeatureKey } from '@/lib/features';

/** All Allow/Block settings for one user (current site). */
export async function accessMapFor(userId: string, site?: string): Promise<AccessMap> {
  const db = site ? prismaFor(site) : prisma;
  const rows = await db.userAccess.findMany({ where: { userId }, select: { feature: true, allow: true } });
  const out: AccessMap = {};
  for (const r of rows) if (FEATURE_KEYS.includes(r.feature)) out[r.feature] = r.allow;
  return out;
}

/** Allow / Block if Admin set one for this user, otherwise null. */
export async function overrideFor(userId: string | undefined, key: FeatureKey): Promise<boolean | null> {
  if (!userId) return null;
  const row = await prisma.userAccess.findUnique({ where: { userId_feature: { userId, feature: key } }, select: { allow: true } });
  return row ? row.allow : null;
}

/**
 * Does this user have the feature? Admin's Allow/Block wins; otherwise the
 * normal rule (a value, or a function that works it out) decides.
 */
export async function can(
  user: { id?: string } | undefined | null,
  key: FeatureKey,
  normally: boolean | (() => boolean | Promise<boolean>)
): Promise<boolean> {
  const set = await overrideFor(user?.id, key);
  if (set !== null) return set;
  return typeof normally === 'function' ? normally() : normally;
}

export const isAdminOrDirectorRole = (role: unknown) => role === 'ADMIN' || role === 'DIRECTOR';
