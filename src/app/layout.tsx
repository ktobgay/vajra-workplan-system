import type { Metadata } from 'next';
// Fonts are bundled from npm (no Google Fonts download at build time, which
// used to make Render builds fail intermittently).
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource/eb-garamond/500.css';
import '@fontsource/eb-garamond/600.css';
import '@fontsource/eb-garamond/700.css';
import './globals.css';
import Providers from '@/components/Providers';
import AppShell from '@/components/AppShell';

export const metadata: Metadata = {
  title: 'Vajra Work Plan System',
  description: 'Vajra Work Plan System: work plans, work distribution and daily reporting.',
  icons: { icon: '/branding/favicon.ico' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="app-backdrop" aria-hidden="true" />
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
