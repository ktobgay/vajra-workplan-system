'use client';

import { useEffect, useState } from 'react';
import { signIn, useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const { status } = useSession();
  useEffect(() => {
    // Only skip the form if the session is genuinely live (SessionGate signs out stale ones).
    if (status === 'authenticated') {
      const last = Number(localStorage.getItem('vajra-last-seen')) || 0;
      if (Date.now() - last <= 45_000) router.replace('/work-plans');
    }
  }, [status, router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    const res = await signIn('credentials', { email, password, redirect: false });
    setLoading(false);
    if (res?.error) {
      setError('Incorrect email or password.');
    } else {
      try {
        localStorage.setItem('vajra-last-seen', String(Date.now()));
      } catch {}
      router.push('/work-plans');
    }
  }

  return (
    <div className="login-page">
      <div className="login-backdrop" aria-hidden="true" />
      <div className="login-card">
        <img src="/branding/logo.png" alt="Vajra InfraTech" className="login-mark" />
        <h1 className="login-title">Vajra InfraTech</h1>
        <p className="login-subtitle">Work Plan System</p>
        <form onSubmit={handleSubmit}>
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
