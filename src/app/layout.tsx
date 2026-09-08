import type { Metadata } from 'next';
import { EB_Garamond } from 'next/font/google';
import './globals.css';
import Providers from '@/components/Providers';
import TopNav from '@/components/TopNav';

// Self-hosted by Next's build (no runtime network call, so it still works
// inside the app even though headless Chromium/the server has none of this
// installed) — exposed as a CSS variable and applied to every font-family
// declaration in globals.css.
const garamond = EB_Garamond({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-garamond' });

export const metadata: Metadata = {
  title: 'Vajra InfraTech — Work Plan System',
  description: 'Work Plan, Work Distribution & Reporting for Vajra InfraTech Pte. Ltd.',
  icons: { icon: '/branding/favicon.ico' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={garamond.variable}>
      <body>
        <div className="app-backdrop" aria-hidden="true" />
        <Providers>
          <div className="app-shell">
            <TopNav />
            <main className="main">{children}</main>
          </div>
        </Providers>
      </body>
    </html>
  );
}
