'use client';

import { useEffect, useState } from 'react';
import { signIn, useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { APP_NAME, DEFAULT_SITE, siteLogoTone, siteBranding } from '@/lib/sites';

/** Where to start: on VCSC-2 the heads open Site Operations; everyone else (and VCSC-1) opens Work Plan. */
async function firstPage(): Promise<string> {
  const d = await fetch('/api/site-operations?access=1')
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  return d?.isHead ? '/site-operations' : '/work-plans';
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Each project site has its own database — pick which one to sign in to.
  const [sites, setSites] = useState<{ key: string; label: string }[]>([]);
  const [site, setSite] = useState('');

  useEffect(() => {
    fetch('/api/sites')
      .then((r) => r.json())
      .then((list: { key: string; label: string }[]) => {
        setSites(list);
        let last = '';
        try {
          last = localStorage.getItem('vajra-site') || '';
        } catch {}
        setSite(list.some((s) => s.key === last) ? last : list.length === 1 ? list[0].key : '');
      })
      .catch(() => {});
  }, []);

  const { status } = useSession();
  useEffect(() => {
    // Only skip the form if the session is genuinely live (SessionGate signs out stale ones).
    if (status === 'authenticated') {
      const last = Number(localStorage.getItem('vajra-last-seen')) || 0;
      if (Date.now() - last <= 45_000) firstPage().then((p) => router.replace(p));
    }
  }, [status, router]);

  // Green logo for VCSC-2, brown for VCSC-1 — follow the site as it's picked.
  useEffect(() => {
    document.documentElement.dataset.logo = siteLogoTone(site || DEFAULT_SITE);
  }, [site]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    // The cookie tells the server which site's database every request uses.
    document.cookie = `wp_site=${site}; path=/; max-age=31536000; samesite=lax`;
    try {
      localStorage.setItem('vajra-site', site);
    } catch {}
    const res = await signIn('credentials', { email, password, site, redirect: false });
    setLoading(false);
    if (res?.error) {
      setError('Incorrect email or password.');
    } else {
      try {
        localStorage.setItem('vajra-last-seen', String(Date.now()));
      } catch {}
      router.push(await firstPage());
    }
  }

  return (
    <div className="login-page">
      <div className="login-backdrop" aria-hidden="true" />
      <div className="login-card">
        <img src={siteBranding(site || DEFAULT_SITE).logo.replace(/\.png$/, '-light.png')} alt="Vajra" className="login-mark" />
        <h1 className="login-title">{APP_NAME}</h1>
        <form onSubmit={handleSubmit}>
          {sites.length > 1 && (
            <div className="field">
              <label>Project site</label>
              <select value={site} onChange={(e) => setSite(e.target.value)} required>
                <option value="">Select site…</option>
                {sites.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label>Email</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="field">
            <label>Password</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          {error && <p className="login-error">{error}</p>}
          <button className="btn btn-gold" type="submit" disabled={loading}>
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}
