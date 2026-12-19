import { PrismaClient } from '@prisma/client';
import { AsyncLocalStorage } from 'node:async_hooks';
import { cookies } from 'next/headers';
import { DEFAULT_SITE, SITE_COOKIE, normalizeSite, siteDatabaseUrl } from '@/lib/sites';

// One Prisma client per project site (each site has its own database).
const globalForPrisma = global as unknown as { prismaBySite?: Map<string, PrismaClient> };
const clients = globalForPrisma.prismaBySite ?? new Map<string, PrismaClient>();
globalForPrisma.prismaBySite = clients;

/** The Prisma client for one site's database. */
export function prismaFor(site: string): PrismaClient {
  const key = normalizeSite(site);
  let client = clients.get(key);
  if (!client) {
    client = new PrismaClient({
      datasources: { db: { url: siteDatabaseUrl(key) } },
      log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
    });
    clients.set(key, client);
  }
  return client;
}

const siteOverride = new AsyncLocalStorage<string>();

/**
 * Runs `fn` against one site's database whatever the cookie says — for the
 * pages used without signing in, where the scanned QR says which site it is.
 */
export const runWithSite = <T>(site: string, fn: () => Promise<T>): Promise<T> => siteOverride.run(normalizeSite(site), fn);

/** The site the current request is for (from the cookie set at login). */
export function currentSite(): string {
  const forced = siteOverride.getStore();
  if (forced) return forced;
  try {
    return normalizeSite(cookies().get(SITE_COOKIE)?.value);
  } catch (e: any) {
    // Next's "this route is dynamic" signal must pass through untouched.
    if (e?.digest === 'DYNAMIC_SERVER_USAGE') throw e;
    // Outside a request (scripts, build) — the default database.
    return DEFAULT_SITE;
  }
}

/**
 * `prisma` looks like a normal client but routes every call to the database
 * of the site the current request belongs to.
 */
export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = prismaFor(currentSite()) as any;
    const value = client[prop];
    return typeof value === 'function' ? value.bind(client) : value;
  },
});
