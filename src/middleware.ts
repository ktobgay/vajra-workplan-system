import { withAuth } from 'next-auth/middleware';

export default withAuth({ pages: { signIn: '/login' } });

export const config = {
  matcher: ['/((?!api|login|_next|branding|favicon.ico).*)'],
};
