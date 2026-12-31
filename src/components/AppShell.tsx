'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import { APP_NAME, siteBranding, siteLogoTone } from '@/lib/sites';
import { blockedBy, decide, type AccessMap } from '@/lib/features';
import { SITE_OPERATIONS_SITE } from '@/lib/siteOperationsTypes';
import { SAFETY_STORE_SITE } from '@/lib/safetyStoreTypes';
import { WORK_DONE_SITE } from '@/lib/workDoneTypes';
import { toLocalISODate } from '@/lib/format';
import {
  CalendarCheck,
  CalendarClock,
  ChevronsLeft,
  ClipboardList,
  FileText,
  Gauge,
  Wallet,
  ScrollText,
  Award,
  KeyRound,
  LogOut,
  Menu,
  Network,
  ShieldCheck,
  Palette,
  Database,
  Truck,
  UserCheck,
  Users,
  UsersRound,
  Workflow,
  X,
  CalendarDays,
  ChevronDown,
  PackageSearch,
  Warehouse,
  Banknote,
  ListChecks,
  HardHat,
  Ruler,
  type LucideIcon,
} from 'lucide-react';

type NavItem = { href: string; label: string; icon: LucideIcon; badge?: number; badgeTitle?: string };

// Work Plan → Work Distribution → Work Report are the same day's paperwork,
// in the order it is filled in.
const DAILY_NAV: NavItem[] = [
  { href: '/weekly-plans', label: 'Weekly Plan', icon: CalendarDays },
  { href: '/work-plans', label: 'Work Plan', icon: ClipboardList },
  { href: '/work-distributions', label: 'Work Distribution', icon: Workflow },
  { href: '/work-report', label: 'Work Report', icon: FileText },
  { href: '/daily-attendance', label: 'Daily Attendance', icon: CalendarCheck },
  { href: '/manpower-requisitions', label: 'Manpower Requisitions', icon: UsersRound },
  { href: '/reservations', label: 'Worker Reservations', icon: CalendarClock },
  { href: '/material-requests', label: 'Material Requests', icon: PackageSearch },
];

// VCSC-2 only: everything waiting for a head, in one list.
const SITE_OPERATIONS_NAV: NavItem = { href: '/site-operations', label: 'Site Operations', icon: ListChecks };

// VCSC-2 only: measurements, abstract and BOQ.
const WORK_DONE_NAV: NavItem = { href: '/work-done', label: 'Work Done', icon: Ruler };

const ADMIN_NAV: NavItem[] = [
  { href: '/master-data', label: 'Master Data', icon: Database },
  { href: '/org', label: 'Org Chart & Heads', icon: Network },
  { href: '/users', label: 'Users', icon: Users },
  { href: '/attendance', label: 'Attendance', icon: UserCheck },
  { href: '/settings/branding', label: 'Branding', icon: Palette },
  { href: '/accounts-imprest', label: 'Accounts & Imprest', icon: Banknote },
];

// Admin pages and the Access Control switch for each (see src/lib/features.ts).
const ADMIN_FEATURE: Record<string, string> = {
  '/master-data': 'masterData',
  '/org': 'orgChart',
  '/users': 'users',
  '/attendance': 'attendanceLog',
  '/settings/branding': 'branding',
  '/accounts-imprest': 'accountsImprest',
};
const ACCESS_NAV: NavItem = { href: '/access', label: 'Access Control', icon: ShieldCheck };

const ALL_NAV: NavItem[] = [
  SITE_OPERATIONS_NAV,
  ...DAILY_NAV,
  WORK_DONE_NAV,
  { href: '/tool-checkouts', label: 'Store & Procurement', icon: Warehouse },
  { href: '/safety-store', label: 'Safety Store', icon: HardHat },
  { href: '/vehicle-engagement', label: 'Vehicle Engagement', icon: Truck },
  { href: '/dashboard', label: 'Dashboard', icon: Gauge },
  { href: '/expense-statement', label: 'Expense & Income', icon: Wallet },
  { href: '/muster-roll', label: 'Muster Roll', icon: ScrollText },
  { href: '/pms', label: 'PMS', icon: Award },
  { href: '/account', label: 'Account', icon: KeyRound },
  ...ADMIN_NAV,
  ACCESS_NAV,
];

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase();
}

function useNavAccess() {
  const { data: session } = useSession();
  const role = (session?.user as any)?.role;
  const isAdmin = role === 'ADMIN';
  const isAdminOrDirector = role === 'ADMIN' || role === 'DIRECTOR';
  const access = (session?.user as any)?.access as AccessMap | undefined;
  // Tool Requisitions and Vehicle Engagement deliberately exclude Admin —
  // these "strict" endpoints have no Admin bypass (see src/lib/org.ts).
  const [isProcurementHead, setIsProcurementHead] = useState(false);
  const [isMechanicalHead, setIsMechanicalHead] = useState(false);
  // Real Store & Procurement / Mechanical heads manage parts of Master Data.
  const [isRealStoreHead, setIsRealStoreHead] = useState(false);
  const [isRealMechanicalHead, setIsRealMechanicalHead] = useState(false);
  // Muster Roll: HR & Admin head, Project Engineer head, Director, Admin.
  const [canMusterRoll, setCanMusterRoll] = useState(false);
  useEffect(() => {
    if (!session?.user) return;
    fetch('/api/muster-rolls?access=1')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setCanMusterRoll(!!d?.access?.canView))
      .catch(() => {});
  }, [session?.user]);
  // PMS: Admin, Director, HR & Admin head and named assessors. The badge is an
  // assessor's people still to mark, once they have been reminded.
  const [pms, setPms] = useState<{ canView: boolean; pending: number }>({ canView: false, pending: 0 });
  useEffect(() => {
    if (!session?.user) return;
    fetch('/api/pms?access=1')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setPms({ canView: !!d?.access?.canView, pending: d?.pendingForMe ?? 0 }))
      .catch(() => {});
  }, [session?.user]);
  // Any division/section/unit head gets their own Expense Dashboard.
  const [isHead, setIsHead] = useState(false);
  const [siteName, setSiteName] = useState('');
  const sessionSite = (session?.user as any)?.site as string | undefined;

  useEffect(() => {
    if (!sessionSite) return;
    fetch('/api/sites')
      .then((r) => r.json())
      .then((list: { key: string; label: string }[]) => setSiteName(list.length > 1 ? list.find((s) => s.key === sessionSite)?.label ?? '' : ''))
      .catch(() => {});
  }, [sessionSite]);

  useEffect(() => {
    if (!session?.user || isAdminOrDirector) return;
    fetch('/api/org/my-nodes')
      .then((r) => r.json())
      .then((d) => setIsHead(Array.isArray(d) && d.length > 0))
      .catch(() => {});
  }, [session?.user, isAdminOrDirector]);

  useEffect(() => {
    if (!session?.user) return;
    fetch('/api/org/can-access-tool-checkouts')
      .then((r) => r.json())
      .then((d) => setIsProcurementHead(!!d?.allowed))
      .catch(() => {});
    fetch('/api/org/can-access-vehicle-engagement')
      .then((r) => r.json())
      .then((d) => setIsMechanicalHead(!!d?.allowed))
      .catch(() => {});
  }, [session?.user]);

  // Store & Procurement head: out-of-stock / low-stock items, requisitions
  // waiting to be issued and pending material requests, as a sidebar badge.
  const [storeAlerts, setStoreAlerts] = useState<{ total: number; title: string } | null>(null);
  useEffect(() => {
    if (!isProcurementHead) return;
    const load = () =>
      fetch('/api/store/alerts')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!d) return;
          const parts = [
            d.outOfStock?.length ? `${d.outOfStock.length} out of stock` : '',
            d.lowStock?.length ? `${d.lowStock.length} low on stock` : '',
            d.awaitingIssue ? `${d.awaitingIssue} awaiting issue` : '',
            d.pendingMaterialRequests ? `${d.pendingMaterialRequests} material request(s)` : '',
          ].filter(Boolean);
          setStoreAlerts({ total: d.total ?? 0, title: parts.join(' · ') });
        })
        .catch(() => {});
    load();
    const t = setInterval(load, 10 * 60 * 1000);
    return () => clearInterval(t);
  }, [isProcurementHead]);

  useEffect(() => {
    if (!session?.user || isAdmin) return;
    fetch('/api/org/am-i-store-procurement-head')
      .then((r) => r.json())
      .then((d) => setIsRealStoreHead(!!d?.allowed))
      .catch(() => {});
    fetch('/api/org/am-i-mechanical-head')
      .then((r) => r.json())
      .then((d) => setIsRealMechanicalHead(!!d?.allowed))
      .catch(() => {});
  }, [session?.user, isAdmin]);

  const [leaveAlerts, setLeaveAlerts] = useState<{ total: number; title: string } | null>(null);
  const leaveBlocked = !!blockedBy('/daily-attendance', access);
  useEffect(() => {
    if (!session?.user || leaveBlocked) return;
    const loadLeave = () =>
      fetch('/api/daily-attendance/leave?alerts=1')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!d) return;
          const parts = [
            d.supPending ? `${d.supPending} awaiting supervisor` : '',
            d.finalPending ? `${d.finalPending} awaiting GM/HRAD approval` : '',
          ].filter(Boolean);
          setLeaveAlerts({ total: d.pendingForMe ?? 0, title: parts.join(' · ') });
        })
        .catch(() => {});
    loadLeave();
    const t = setInterval(loadLeave, 30 * 1000);
    return () => clearInterval(t);
  }, [session?.user, leaveBlocked]);

  // Site Operations: null = not for this person or site. The page itself sends a fresh number as things get done.
  const [siteOps, setSiteOps] = useState<number | null>(null);
  const signedIn = !!session?.user;
  useEffect(() => {
    if (!signedIn || sessionSite !== SITE_OPERATIONS_SITE) {
      setSiteOps(null);
      return;
    }
    const loadCount = () =>
      fetch(`/api/site-operations?count=1&date=${toLocalISODate(new Date())}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setSiteOps(d.canView ? d.count : null))
        .catch(() => {});
    const fromPage = (e: Event) => setSiteOps((e as CustomEvent<number>).detail);
    loadCount();
    const t = setInterval(loadCount, 5 * 60 * 1000);
    window.addEventListener('site-operations-count', fromPage);
    return () => {
      clearInterval(t);
      window.removeEventListener('site-operations-count', fromPage);
    };
  }, [signedIn, sessionSite]);

  // Safety Store (VCSC-2): null = not for this person or site. Its pages say when stock changed.
  const [safety, setSafety] = useState<{ isHead: boolean; out: number; low: number } | null>(null);
  useEffect(() => {
    if (!signedIn || sessionSite !== SAFETY_STORE_SITE) {
      setSafety(null);
      return;
    }
    const loadSafety = () =>
      fetch('/api/safety-store?access=1')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => setSafety(d?.allowed ? d : null))
        .catch(() => {});
    loadSafety();
    const t = setInterval(loadSafety, 10 * 60 * 1000);
    window.addEventListener('safety-store-changed', loadSafety);
    return () => {
      clearInterval(t);
      window.removeEventListener('safety-store-changed', loadSafety);
    };
  }, [signedIn, sessionSite]);

  // Work Done (VCSC-2): null = not for this person or site. The badge is what waits for their check.
  const [toCheck, setToCheck] = useState<number | null>(null);
  useEffect(() => {
    if (!signedIn || sessionSite !== WORK_DONE_SITE) {
      setToCheck(null);
      return;
    }
    const loadToCheck = () =>
      fetch('/api/work-done?access=1')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => setToCheck(d?.allowed ? d.toCheck : null))
        .catch(() => {});
    loadToCheck();
    const t = setInterval(loadToCheck, 10 * 60 * 1000);
    window.addEventListener('work-done-changed', loadToCheck);
    return () => {
      clearInterval(t);
      window.removeEventListener('work-done-changed', loadToCheck);
    };
  }, [signedIn, sessionSite]);

  const operations: NavItem[] = [];
  if (decide(access, 'dashboard', isAdminOrDirector || isHead)) {
    operations.push({ href: '/dashboard', label: 'Dashboard', icon: Gauge });
    operations.push({ href: '/expense-statement', label: 'Expense & Income', icon: Wallet });
  }
  if (isProcurementHead)
    operations.push({ href: '/tool-checkouts', label: 'Store & Procurement', icon: Warehouse, badge: storeAlerts?.total || undefined, badgeTitle: storeAlerts?.title });
  if (safety)
    operations.push({
      href: '/safety-store', label: 'Safety Store', icon: HardHat, badge: safety.out + safety.low || undefined,
      badgeTitle: [safety.out ? `${safety.out} out of stock` : '', safety.low ? `${safety.low} low on stock` : ''].filter(Boolean).join(' · ') || undefined,
    });
  if (isMechanicalHead) operations.push({ href: '/vehicle-engagement', label: 'Vehicle Engagement', icon: Truck });
  if (canMusterRoll) operations.push({ href: '/muster-roll', label: 'Muster Roll', icon: ScrollText });
  if (pms.canView) operations.push({ href: '/pms', label: 'PMS', icon: Award, badge: pms.pending || undefined, badgeTitle: pms.pending ? `${pms.pending} still to assess` : undefined });
  if (!isAdmin && decide(access, 'masterData', isRealStoreHead || isRealMechanicalHead || !!safety?.isHead))
    operations.push({ href: '/master-data', label: 'Master Data', icon: Database });

  const daily = DAILY_NAV.filter((item) => !blockedBy(item.href, access));
  if (toCheck !== null) {
    const after = daily.findIndex((i) => i.href === '/work-distributions') + 1;
    daily.splice(after || daily.length, 0, { ...WORK_DONE_NAV, badge: toCheck || undefined, badgeTitle: toCheck ? `${toCheck} measurement(s) to check` : undefined });
  }
  if (siteOps !== null)
    daily.unshift({ ...SITE_OPERATIONS_NAV, badge: siteOps || undefined, badgeTitle: siteOps ? `${siteOps} waiting for you` : undefined });
  // Admin keeps these unless Blocked; anyone else only if Allowed. Master Data
  // for non-Admins sits under Operations above.
  const admin = ADMIN_NAV.filter((item) => (isAdmin || item.href !== '/master-data') && decide(access, ADMIN_FEATURE[item.href], isAdmin));
  if (isAdmin) admin.push(ACCESS_NAV);

  return { session, isAdmin, daily, operations, admin, siteName, leaveAlerts };
}

function NavLink({ item, active, collapsed, onNavigate }: { item: NavItem; active: boolean; collapsed: boolean; onNavigate: () => void }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      className={`side-link ${active ? 'active' : ''}`}
      onClick={onNavigate}
      title={[collapsed ? item.label : '', item.badgeTitle ?? ''].filter(Boolean).join(' — ') || undefined}
    >
      <Icon className="side-link-icon" size={18} strokeWidth={1.9} aria-hidden="true" />
      <span className="side-link-label">{item.label}</span>
      {!!item.badge && <span className="side-link-badge">{item.badge > 99 ? '99+' : item.badge}</span>}
    </Link>
  );
}

function UserMenu({ name, designation, collapsed }: { name: string; designation: string; collapsed: boolean }) {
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
    <div className="side-user" ref={ref}>
      {open && (
        <div className="side-user-menu" onClick={() => setOpen(false)}>
          <Link href="/account" className="dropdown-item">
            <KeyRound size={16} aria-hidden="true" /> Change Password
          </Link>
          <button type="button" className="dropdown-item" onClick={() => signOut({ callbackUrl: '/login' })}>
            <LogOut size={16} aria-hidden="true" /> Sign out
          </button>
        </div>
      )}
      <button type="button" className="side-user-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} title={collapsed ? name : undefined}>
        <span className="user-avatar">{initials(name || '?')}</span>
        <span className="side-user-text">
          <span className="side-user-name">{name}</span>
          {designation && <span className="side-user-role">{designation}</span>}
        </span>
        <ChevronDown className="side-user-chev" size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

function todayLabel() {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { session, daily, operations, admin, siteName, leaveAlerts } = useNavAccess();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [today, setToday] = useState('');

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem('vajra-sidebar') === 'collapsed');
    } catch {}
    setToday(todayLabel());
  }, []);
  useEffect(() => setMobileOpen(false), [pathname]);
  // Keep the watermark logo in step with the signed-in site.
  const signedInSite = (session?.user as any)?.site as string | undefined;
  useEffect(() => {
    if (signedInSite) document.documentElement.dataset.logo = siteLogoTone(signedInSite);
  }, [signedInSite]);

  if (pathname === '/login' || pathname.startsWith('/apply-leave') || pathname === '/card')
    return <main className="main main-bare">{children}</main>;

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem('vajra-sidebar', c ? 'open' : 'collapsed');
      } catch {}
      return !c;
    });
  };

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + '/');
  const current = [...ALL_NAV].sort((a, b) => b.href.length - a.href.length).find((n) => isActive(n.href));
  const closeMobile = () => setMobileOpen(false);
  const user = session?.user;

  return (
    <div className={`shell ${collapsed ? 'is-collapsed' : ''} ${mobileOpen ? 'is-mobile-open' : ''}`}>
      <aside className="sidebar" aria-label="Main navigation">
        <div className="sidebar-brand">
          <img src={siteBranding((session?.user as any)?.site).logo} alt="Vajra" className="sidebar-logo" />
          <div className="sidebar-brand-text">
            <span className="sidebar-brand-name">Vajra</span>
            <span className="sidebar-brand-sub">BuildFlow</span>
          </div>
          <button type="button" className="sidebar-close" onClick={closeMobile} aria-label="Close menu">
            <X size={18} />
          </button>
        </div>
        {siteName && (
          <div className="site-chip" title="The project site you are signed in to">
            <span className="site-chip-dot" />
            <span className="side-link-label">{siteName}</span>
          </div>
        )}

        <nav className="sidebar-nav">
          <div className="side-section">Daily work</div>
          {daily.map((item) => {
            const enriched =
              item.href === '/daily-attendance' && leaveAlerts?.total
                ? { ...item, badge: leaveAlerts.total, badgeTitle: leaveAlerts.title }
                : item;
            return <NavLink key={item.href} item={enriched} active={isActive(item.href)} collapsed={collapsed} onNavigate={closeMobile} />;
          })}
          {operations.length > 0 && (
            <>
              <div className="side-section">Operations</div>
              {operations.map((item) => (
                <NavLink key={item.href} item={item} active={isActive(item.href)} collapsed={collapsed} onNavigate={closeMobile} />
              ))}
            </>
          )}
          {admin.length > 0 && (
            <>
              <div className="side-section">Administration</div>
              {admin.map((item) => (
                <NavLink key={item.href} item={item} active={isActive(item.href)} collapsed={collapsed} onNavigate={closeMobile} />
              ))}
            </>
          )}
        </nav>

        <div className="sidebar-foot">
          {user && <UserMenu name={user.name || ''} designation={String((user as any).designation || '')} collapsed={collapsed} />}
          <button type="button" className="collapse-btn" onClick={toggleCollapsed} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            <ChevronsLeft size={18} />
            <span className="side-link-label">Collapse</span>
          </button>
        </div>
      </aside>
      <div className="sidebar-scrim" onClick={closeMobile} aria-hidden="true" />

      <div className="shell-main">
        <header className="topbar">
          <button type="button" className="menu-btn" onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <Menu size={20} />
          </button>
          <div className="topbar-title">
            {current && <current.icon size={18} strokeWidth={1.9} aria-hidden="true" />}
            <span>{current?.label ?? APP_NAME}</span>
          </div>
          {today && (
            <div className="topbar-date">
              <CalendarDays size={16} aria-hidden="true" />
              <span>{today}</span>
            </div>
          )}
        </header>
        <main className="main">
          <div className="page-enter" key={pathname}>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
