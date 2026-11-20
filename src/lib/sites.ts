/**
 * Project sites. Each site has its own, completely separate database (users,
 * master data, plans, reports). The person picks the site on the login page;
 * the choice is kept in the `wp_site` cookie and stamped into the login
 * session, so a session from one site can never be used against another.
 *
 * DATABASE_URL is the original (VCSC-2) database. A site only appears on the
 * login page once its database URL is configured.
 */
export const SITE_COOKIE = 'wp_site';
export const DEFAULT_SITE = 'vcsc2';

// Logo per site: VCSC-2 uses the green Vajra InfraTech mark, VCSC-1 the
// brown Vajra Builders mark (files in public/branding/*-green / *-brown).
const SITE_DEFS = [
  { key: 'vcsc1', label: 'VCSC-1', env: 'DATABASE_URL_VCSC1', logo: 'brown' },
  { key: 'vcsc2', label: 'VCSC-2', env: 'DATABASE_URL', logo: 'green' },
] as const;

export const APP_NAME = 'Vajra BuildFlow';

/** 'green' | 'brown' — which logo colour a site uses. */
export function siteLogoTone(key: string | null | undefined): 'green' | 'brown' {
  return SITE_DEFS.find((s) => s.key === key)?.logo ?? 'green';
}

/** Public URLs of a site's logo, emblem (no wordmark) and favicon. */
export function siteBranding(key: string | null | undefined) {
  const tone = siteLogoTone(key);
  return {
    tone,
    logo: `/branding/logo-${tone}.png`,
    emblem: `/branding/emblem-${tone}.png`,
    favicon: `/branding/favicon-${tone}.ico`,
  };
}

export type SiteInfo = { key: string; label: string; logo: string };

export function siteDatabaseUrl(key: string): string | undefined {
  const def = SITE_DEFS.find((s) => s.key === key);
  return def ? process.env[def.env] || undefined : undefined;
}

/** Sites that have a database configured. */
export function availableSites(): SiteInfo[] {
  return SITE_DEFS.filter((s) => !!process.env[s.env]).map(({ key, label }) => ({ key, label, logo: siteBranding(key).logo }));
}

/** A valid, configured site key — anything else falls back to the default. */
export function normalizeSite(key: string | null | undefined): string {
  return key && siteDatabaseUrl(key) ? key : DEFAULT_SITE;
}

export function siteLabel(key: string): string {
  return SITE_DEFS.find((s) => s.key === key)?.label ?? key;
}
