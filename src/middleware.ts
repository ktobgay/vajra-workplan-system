import { NextResponse, type NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { blockedBy, type AccessMap } from '@/lib/features';

/**
 * Pages need a sign-in (as before). For signed-in people, a page or API that
 * Admin has Blocked for them in Access Control is shut here.
 */
export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const isApi = pathname.startsWith('/api/');
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });

  if (!token) {
    if (isApi) return NextResponse.next(); // each API checks the sign-in itself
    // An ID-card QR scanned by someone not signed in: show the public card
    // page (name and documents link) instead of the login page.
    if (pathname === '/daily-attendance/scan' && req.nextUrl.searchParams.get('c')) {
      const card = new URL('/card', req.url);
      card.searchParams.set('c', req.nextUrl.searchParams.get('c')!);
      return NextResponse.redirect(card);
    }
    const login = new URL('/login', req.url);
    login.searchParams.set('callbackUrl', pathname + search);
    return NextResponse.redirect(login);
  }

  const blocked = blockedBy(pathname, token.access as AccessMap | undefined);
  if (blocked) {
    if (isApi) return NextResponse.json({ error: `You don't have access to ${blocked.label}. Ask Admin if you need it.` }, { status: 403 });
    // After login everyone lands on Work Plan; send them to a page they do have.
    if (pathname === '/work-plans') {
      const access = token.access as AccessMap;
      const next = LANDING.find((p) => !blockedBy(p, access));
      if (next) return NextResponse.redirect(new URL(next, req.url));
    }
    const to = new URL('/no-access', req.url);
    to.searchParams.set('page', blocked.label);
    return NextResponse.redirect(to);
  }
  return NextResponse.next();
}

const LANDING = ['/daily-attendance', '/work-distributions', '/work-report', '/manpower-requisitions', '/account'];

export const config = {
  // API sign-in/out, the login, phone leave and public ID card pages, and static files are left alone.
  matcher: ['/((?!api/auth|api/apply-leave|login|apply-leave|card|no-access|_next|branding|favicon.ico|sw.js).*)'],
};
