import type { Metadata } from 'next';
import { cookies } from 'next/headers';
// Fonts are bundled from npm (no Google Fonts download at build time, which
// used to make Render builds fail intermittently).
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource/eb-garamond/500.css';
import '@fontsource/eb-garamond/600.css';
import '@fontsource/eb-garamond/700.css';
import './globals.css';
import Providers from '@/components/Providers';
import AppShell from '@/components/AppShell';
import { APP_NAME, SITE_COOKIE, siteBranding, siteLogoTone } from '@/lib/sites';

function siteFromCookie() {
  return cookies().get(SITE_COOKIE)?.value;
}

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: APP_NAME,
    description: `${APP_NAME}: work plans, work distribution and daily reporting.`,
    icons: { icon: siteBranding(siteFromCookie()).favicon },
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // data-logo picks the green (VCSC-2) or brown (VCSC-1) logo for the
  // CSS-drawn watermarks; the login page updates it as the site is chosen.
  return (
    <html lang="en" data-logo={siteLogoTone(siteFromCookie())}>
      <body>
        <div className="app-backdrop" aria-hidden="true" />
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
