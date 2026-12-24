'use client';

import { useEffect } from 'react';
import { SessionProvider, signOut, useSession } from 'next-auth/react';
import SelectEnhancer from './SelectEnhancer';

const HEARTBEAT_KEY = 'vajra-last-seen';
const HEARTBEAT_MS = 10_000;
// If no open tab has pinged within this window, the app was closed — the next
// open must start at the login page instead of resuming the old session.
const STALE_MS = 45_000;

function readLastSeen() {
  try {
    return Number(localStorage.getItem(HEARTBEAT_KEY)) || 0;
  } catch {
    return 0;
  }
}

function SessionGate() {
  const { status } = useSession();

  useEffect(() => {
    if (status === 'loading') return;
    const ping = () => {
      try {
        localStorage.setItem(HEARTBEAT_KEY, String(Date.now()));
      } catch {}
    };
    if (status === 'authenticated' && Date.now() - readLastSeen() > STALE_MS) {
      signOut({ callbackUrl: '/login' });
      return;
    }
    ping();
    const t = setInterval(ping, HEARTBEAT_MS);
    window.addEventListener('pagehide', ping);
    return () => {
      clearInterval(t);
      window.removeEventListener('pagehide', ping);
    };
  }, [status]);

  return null;
}

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider refetchInterval={60}>
      <SessionGate />
      <SelectEnhancer />
      {children}
    </SessionProvider>
  );
}
