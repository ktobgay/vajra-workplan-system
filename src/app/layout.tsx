import type { Metadata, Viewport } from 'next';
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
import PwaInstallPrompt from '@/components/PwaInstallPrompt';
import { APP_NAME, SITE_COOKIE, siteBranding, siteLogoTone } from '@/lib/sites';

function siteFromCookie() {
  return cookies().get(SITE_COOKIE)?.value;
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#1b3a24' };

export async function generateMetadata(): Promise<Metadata> {
  const tone = siteLogoTone(siteFromCookie());
  return {
    title: APP_NAME,
    description: `${APP_NAME}: work plans, work distribution and daily reporting.`,
    // Home-screen app: each site gets its own icon (green VCSC-2, brown VCSC-1).
    manifest: `/branding/manifest-${tone}.webmanifest`,
    appleWebApp: { capable: true, statusBarStyle: 'default', title: APP_NAME },
    icons: { icon: siteBranding(siteFromCookie()).favicon, apple: `/branding/apple-touch-icon-${tone}.png` },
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
          <PwaInstallPrompt icon={`/branding/app-icon-${siteLogoTone(siteFromCookie())}-192.png`} />
        </Providers>
      </body>
    </html>
  );
}
