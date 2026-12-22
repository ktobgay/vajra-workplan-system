'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Download, Share, X } from 'lucide-react';

/**
 * "Install Vajra App" bar: Android gets an Install button, iPhone gets the
 * Share → Add to Home Screen tip. Closing it hides it for good on that phone.
 */
export default function PwaInstallPrompt({ icon }: { icon: string }) {
  const pathname = usePathname();
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showIosTip, setShowIosTip] = useState(false);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (localStorage.getItem('vajra_pwa_dismissed') === '1') return;
    } catch {}

    // Already running as installed app? Don't show prompt
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true;
    if (isStandalone) return;

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    const ua = window.navigator.userAgent.toLowerCase();
    const isIos = /iphone|ipad|ipod/.test(ua) && !(window as any).MSStream;
    if (isIos) {
      setShowIosTip(true);
      setDismissed(false);
    }

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setDismissed(false);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem('vajra_pwa_dismissed', '1');
    } catch {}
  }

  async function installAndroid() {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice.catch(() => null);
    setDeferredPrompt(null);
    setDismissed(true);
  }

  // Workers use the no-login leave page; the installed app opens the staff sign-in.
  if (pathname?.startsWith('/apply-leave') || pathname === '/card') return null;
  if (dismissed || (!deferredPrompt && !showIosTip)) return null;

  return (
    <div
      style={{
        position: 'fixed',
        bottom: 14,
        left: 14,
        right: 14,
        zIndex: 95,
        maxWidth: 440,
        margin: '0 auto',
        background: '#1b3a24',
        color: '#fff',
        borderRadius: 14,
        padding: '12px 14px',
        boxShadow: '0 10px 28px rgba(0,0,0,0.28)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <img
          src={icon}
          alt="Vajra"
          style={{ width: 34, height: 34, borderRadius: 8, background: '#fff', padding: 3, flexShrink: 0 }}
        />
        <div style={{ fontSize: 12.5, lineHeight: 1.35 }}>
          <div style={{ fontWeight: 800 }}>Install Vajra App</div>
          {deferredPrompt ? (
            <div style={{ opacity: 0.9, fontSize: 11.5 }}>Add to Home Screen for 1-tap access</div>
          ) : (
            <div style={{ opacity: 0.9, fontSize: 11.5 }}>
              Tap <Share size={12} style={{ verticalAlign: 'middle' }} /> <b>Share</b> → <b>Add to Home Screen</b>
            </div>
          )}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        {deferredPrompt && (
          <button
            type="button"
            onClick={() => void installAndroid()}
            style={{
              background: '#fff',
              color: '#1b3a24',
              border: 0,
              borderRadius: 8,
              padding: '6px 12px',
              fontSize: 12,
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <Download size={13} /> Install
          </button>
        )}
        <button
          type="button"
          onClick={dismiss}
          aria-label="Close install banner"
          style={{ background: 'rgba(255,255,255,0.16)', color: '#fff', border: 0, borderRadius: 8, padding: 6, cursor: 'pointer', display: 'inline-flex' }}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
