'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';

// Work Plan, Work Distribution, and Work Report are the three views of the
// same day's paperwork — grouped under one "Report ▾" menu instead of three
// separate top-level links.
const REPORT_NAV = [
  { href: '/work-plans', label: 'Work Plan' },
  { href: '/work-distributions', label: 'Work Distribution' },
  { href: '/work-report', label: 'Work Report' },
];

const NAV = [
  { href: '/manpower-requisitions', label: 'Manpower Requisitions' },
  { href: '/daily-attendance', label: 'Daily Attendance' },
];

const ADMIN_NAV = [
  { href: '/master-data', label: 'Master Data' },
  { href: '/org', label: 'Org Chart & Heads' },
  { href: '/users', label: 'Users' },
  { href: '/attendance', label: 'Attendance' },
  { href: '/settings/branding', label: 'Branding' },
];

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase();
}

function Dropdown({ trigger, active, children }: { trigger: React.ReactNode; active?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  return (
    <div className="dropdown" ref={ref}>
      <button type="button" className={`nav-link dropdown-trigger ${active ? 'active' : ''}`} onClick={() => setOpen((o) => !o)}>
        {trigger}
      </button>
      {open && (
        <div className="dropdown-menu" onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

export default function TopNav() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const role = (session?.user as any)?.role;
  // Shown only when more than one project site exists.
  const [siteName, setSiteName] = useState('');
  const sessionSite = (session?.user as any)?.site as string | undefined;
  useEffect(() => {
    if (!sessionSite) return;
    fetch('/api/sites')
      .then((r) => r.json())
      .then((list: { key: string; label: string }[]) => setSiteName(list.length > 1 ? list.find((s) => s.key === sessionSite)?.label ?? '' : ''))
      .catch(() => {});
  }, [sessionSite]);
  const isAdmin = role === 'ADMIN';
  const isAdminOrDirector = role === 'ADMIN' || role === 'DIRECTOR';
  // Tool Checkouts and Vehicle Engagement deliberately exclude Admin
  // (confirmed decision) — Director keeps full access. Uses the dedicated
  // "strict" endpoints (see src/lib/org.ts's isStoreProcurementHeadStrict /
  // isMechanicalHeadStrict), not /api/org/my-nodes, which still carries the
  // usual Admin/Director "every node" bypass and would incorrectly grant
  // these to Admin too.
  const [isProcurementHead, setIsProcurementHead] = useState(false);
  const [isMechanicalHead, setIsMechanicalHead] = useState(false);
  // The real Store & Procurement Section head (no Admin/Director bypass —
  // see canManageStoreProcurementMasterData in src/lib/org.ts). "Master
  // Data" itself normally only shows inside the Admin-only dropdown below;
  // without this, a real non-Admin head would have no way to even find
  // their way to the page that now lets them manage it.
  const [isRealStoreProcurementHead, setIsRealStoreProcurementHead] = useState(false);
  // Likewise the real Mechanical head, for Master Data's Drivers & Vehicles.
  const [isRealMechanicalHead, setIsRealMechanicalHead] = useState(false);
  // Any division/section/unit head gets their own Expense Dashboard.
  const [isHead, setIsHead] = useState(false);

  useEffect(() => {
    if (!session?.user || isAdminOrDirector) return;
    fetch('/api/org/my-nodes')
      .then((r) => r.json())
      .then((d) => setIsHead(Array.isArray(d) && d.length > 0));
  }, [session?.user, isAdminOrDirector]);

  useEffect(() => {
    if (!session?.user) return;
    fetch('/api/org/can-access-tool-checkouts')
      .then((r) => r.json())
      .then((d) => setIsProcurementHead(!!d?.allowed));
    fetch('/api/org/can-access-vehicle-engagement')
      .then((r) => r.json())
      .then((d) => setIsMechanicalHead(!!d?.allowed));
  }, [session?.user]);

  useEffect(() => {
    if (!session?.user || isAdmin) return;
    fetch('/api/org/am-i-store-procurement-head')
      .then((r) => r.json())
      .then((d) => setIsRealStoreProcurementHead(!!d?.allowed));
    fetch('/api/org/am-i-mechanical-head')
      .then((r) => r.json())
      .then((d) => setIsRealMechanicalHead(!!d?.allowed));
  }, [session?.user, isAdmin]);

  if (pathname === '/login') return null;

  const adminActive = ADMIN_NAV.some((item) => pathname.startsWith(item.href));
  const reportActive = REPORT_NAV.some((item) => pathname.startsWith(item.href));

  return (
    <header className="topnav">
      <div className="brand">
        <img src="/branding/logo.png" alt="Vajra InfraTech logo" />
        {siteName && (
          <span className="meta" style={{ marginLeft: 10, fontWeight: 600 }} title="The project site you are signed in to">
            {siteName}
          </span>
        )}
      </div>

      <nav className="topnav-links">
        <Dropdown trigger="Report ▾" active={reportActive}>
          {REPORT_NAV.map((item) => (
            <Link key={item.href} href={item.href} className="dropdown-item">
              {item.label}
            </Link>
          ))}
        </Dropdown>
        {NAV.map((item) => (
          <Link key={item.href} href={item.href} className={`nav-link ${pathname.startsWith(item.href) ? 'active' : ''}`}>
            {item.label}
          </Link>
        ))}
        {isProcurementHead && (
          <Link href="/tool-checkouts" className={`nav-link ${pathname.startsWith('/tool-checkouts') ? 'active' : ''}`}>
            Tool Requisitions
          </Link>
        )}
        {(isRealStoreProcurementHead || isRealMechanicalHead) && (
          <Link href="/master-data" className={`nav-link ${pathname.startsWith('/master-data') ? 'active' : ''}`}>
            Master Data
          </Link>
        )}
        {isMechanicalHead && (
          <Link href="/vehicle-engagement" className={`nav-link ${pathname.startsWith('/vehicle-engagement') ? 'active' : ''}`}>
            Vehicle Engagement
          </Link>
        )}
        {(isAdminOrDirector || isHead) && (
          <Link href="/dashboard" className={`nav-link ${pathname.startsWith('/dashboard') ? 'active' : ''}`}>
            Dashboard
          </Link>
        )}
        {isAdmin && (
          <Dropdown trigger="Admin ▾" active={adminActive}>
            {ADMIN_NAV.map((item) => (
              <Link key={item.href} href={item.href} className="dropdown-item">
                {item.label}
              </Link>
            ))}
          </Dropdown>
        )}
      </nav>

      <div className="user-box">
        {session?.user ? (
          <Dropdown
            trigger={
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span className="user-avatar">{initials(session.user.name || '?')}</span>
                <span className="user-name">{session.user.name}</span>
                <span>▾</span>
              </span>
            }
          >
            <Link href="/account" className="dropdown-item">
              Change Password
            </Link>
            <button type="button" className="dropdown-item" onClick={() => signOut({ callbackUrl: '/login' })}>
              Sign out
            </button>
          </Dropdown>
        ) : (
          <Link href="/login" className="btn btn-gold">
            Sign in
          </Link>
        )}
      </div>
    </header>
  );
}
