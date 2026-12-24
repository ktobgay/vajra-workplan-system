import { NextAuthOptions } from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { currentSite, prismaFor } from '@/lib/prisma';
import { DEFAULT_SITE, normalizeSite } from '@/lib/sites';
import { accessMapFor } from '@/lib/access';

// Access Control settings ride in the session and are re-read this often, so
// a change Admin makes reaches the person within about a minute.
const ACCESS_REFRESH_MS = 30_000;
async function loadAccess(token: any) {
  try {
    token.access = await accessMapFor(token.id as string, (token.site as string) ?? DEFAULT_SITE);
    // Shown under the name in the sidebar.
    const me = await prismaFor((token.site as string) ?? DEFAULT_SITE).user.findUnique({ where: { id: token.id as string }, select: { designation: true } });
    token.designation = me?.designation ?? null;
    token.accessAt = Date.now();
  } catch {
    // Keep the last known settings if the database can't be reached.
  }
}

export const authOptions: NextAuthOptions = {
  // Sign-in lasts one working day at most; closing the app also ends it (see Providers).
  session: { strategy: 'jwt', maxAge: 8 * 60 * 60 },
  jwt: { maxAge: 8 * 60 * 60 },
  pages: { signIn: '/login' },
  providers: [
    CredentialsProvider({
      name: 'Credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
        site: { label: 'Site', type: 'text' },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;

        // Each project site has its own database and its own users.
        const site = normalizeSite(credentials.site);
        const user = await prismaFor(site).user.findUnique({
          where: { email: credentials.email.toLowerCase().trim() },
        });
        if (!user || !user.active || !user.passwordHash) return null;

        const valid = await bcrypt.compare(credentials.password, user.passwordHash);
        if (!valid) return null;

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.systemRole,
          site,
        } as any;
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = (user as any).id;
        token.role = (user as any).role;
        token.site = (user as any).site;
        await loadAccess(token);
      } else if (((token.site as string) ?? DEFAULT_SITE) !== currentSite()) {
        // A session issued for one site must never act on another site's
        // database — failing here ends the session.
        throw new Error('Session does not belong to the selected site.');
      } else if (!token.accessAt || Date.now() - (token.accessAt as number) > ACCESS_REFRESH_MS) {
        await loadAccess(token);
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        (session.user as any).id = token.id;
        (session.user as any).role = token.role;
        (session.user as any).site = (token.site as string) ?? DEFAULT_SITE;
        (session.user as any).access = (token.access as Record<string, boolean>) ?? {};
        (session.user as any).designation = (token.designation as string | null) ?? null;
      }
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
};
