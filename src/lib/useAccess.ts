'use client';

import { useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { decide, type AccessMap, type FeatureKey } from '@/lib/features';

/**
 * In the browser: `has('feature', normalRule)` gives Admin's Allow/Block for
 * the signed-in person if one is set, otherwise the normal rule. The server
 * checks the same thing again on every save.
 */
export function useAccess() {
  const { data } = useSession();
  const access = (data?.user as any)?.access as AccessMap | undefined;
  const has = useCallback((key: FeatureKey, normally: boolean) => decide(access, key, normally), [access]);
  return { access, has };
}
