'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowRight, BrainCircuit, Eye, EyeOff, LineChart, ShieldCheck, Zap } from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import { InstallAppHint } from '@/components/pwa/InstallApp';
import type { AuthenticatedClientUser } from './LoginGate';

/** Only the email is kept here. The password is never stored by the site; the phone or browser keeps it. */
const REMEMBER_KEY = 'tostrade_login_v1';

const FEATURES = [
  { icon: Zap, label: 'Live gold and bitcoin' },
  { icon: BrainCircuit, label: 'AI market analysis' },
  { icon: LineChart, label: 'Entry, SL and TP' },
  { icon: ShieldCheck, label: 'Risk-first signals' },
];

export function LoginScreen({
  bootstrapAvailable,
  onAuthenticated,
}: {
  bootstrapAvailable: boolean;
  onAuthenticated: (user: AuthenticatedClientUser) => void;
}) {
  const [mode, setMode] = useState<'login' | 'bootstrap'>('login');
  const [identity, setIdentity] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [totp, setTotp] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [bootSecret, setBootSecret] = useState('');
  const [bootName, setBootName] = useState('');
  const [bootEmail, setBootEmail] = useState('');
  const [bootPassword, setBootPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [remember, setRemember] = useState(true);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(REMEMBER_KEY) ?? 'null') as { email?: string; remember?: boolean } | null;
      if (saved?.remember === false) setRemember(false);
      if (saved?.email) setIdentity(saved.email);
    } catch { /* storage unavailable */ }
  }, []);

  const submitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: identity,
          email: identity,
          password,
          ...(totp.trim() ? { totpCode: totp.trim() } : {}),
          remember,
        }),
      });
      const data = (await res.json()) as {
        authenticated?: boolean;
        mfaRequired?: boolean;
        user?: AuthenticatedClientUser;
        error?: string;
      };
      if (data.mfaRequired) setMfaRequired(true);
      if (!res.ok || !data.authenticated) {
        setError(data.mfaRequired && !totp ? 'Enter the 6-digit code from your authenticator app.' : data.error || 'Email or password is incorrect.');
        return;
      }
      try { localStorage.setItem(REMEMBER_KEY, JSON.stringify(remember ? { email: identity.trim(), remember: true } : { remember: false })); } catch { /* storage unavailable */ }
      setPassword('');
      setTotp('');
      onAuthenticated(data.user ?? { username: identity, role: 'USER' });
    } catch {
      setError('Cannot reach the server. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const submitBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bootstrapSecret: bootSecret, fullName: bootName, email: bootEmail, password: bootPassword }),
      });
      const data = (await res.json()) as { authenticated?: boolean; user?: AuthenticatedClientUser; error?: string };
      if (!res.ok || !data.authenticated) {
        setError(data.error || 'Setup failed.');
        return;
      }
      setBootSecret('');
      setBootPassword('');
      onAuthenticated(data.user ?? { username: bootEmail, email: bootEmail, fullName: bootName, role: 'SUPER_ADMIN' });
    } catch {
      setError('Cannot reach the server. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas lg:grid lg:grid-cols-[1.1fr_1fr]">
      {/* Left: value statement */}
      <section className="relative hidden overflow-hidden border-r border-line lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="gv-grid-bg pointer-events-none absolute inset-0" />
        <div className="pointer-events-none absolute -left-32 top-1/3 h-96 w-96 rounded-full bg-brand/10 blur-3xl" />
        <Link href="/" className="relative">
          <Logo />
        </Link>
        <div className="relative max-w-lg">
          <h1 className="font-display text-5xl font-bold leading-[1.08] text-ink">
            Trade gold with a <span className="text-brand">clear plan</span>, not emotion.
          </h1>
          <p className="mt-5 text-base leading-relaxed text-mute">
            Live gold and bitcoin prices, AI analysis across timeframes, and signals with entry, stop loss and take profit you can act on.
          </p>
          <ul className="mt-8 grid grid-cols-2 gap-3">
            {FEATURES.map(({ icon: Icon, label }) => (
              <li key={label} className="gv-card flex items-center gap-3 px-4 py-3 text-sm text-ink/90">
                <Icon className="h-4 w-4 text-brand" />
                {label}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative max-w-md text-xs leading-relaxed text-mute">
          Signals are for analysis and education. They are not financial advice. Trading gold carries high risk and you can lose money.
        </p>
      </section>

      {/* Right: form */}
      <section className="flex min-h-screen items-center justify-center px-5 pb-[calc(2.5rem+env(safe-area-inset-bottom))] pt-[calc(2.5rem+env(safe-area-inset-top))] lg:min-h-0">
        <div className="w-full max-w-[400px]">
          <div className="mb-8 lg:hidden">
            <Link href="/"><Logo /></Link>
          </div>

          {mode === 'login' ? (
            <>
              <h2 className="font-display text-2xl font-semibold text-ink">Welcome back</h2>
              <p className="mt-1.5 text-sm text-mute">Sign in to your trading desk.</p>

              <form onSubmit={submitLogin} className="mt-8 space-y-4" noValidate>
                {error && (
                  <div role="alert" className="flex items-start gap-2 rounded-xl border border-down/40 bg-down/10 px-3.5 py-3 text-sm text-down">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}
                <div>
                  <label htmlFor="gv-identity" className="gv-label">Email</label>
                  <input id="gv-identity" name="username" className="gv-input" type="text" inputMode="email" autoComplete="username"
                    value={identity} onChange={(e) => setIdentity(e.target.value)} placeholder="you@example.com" required />
                </div>
                <div>
                  <label htmlFor="gv-password" className="gv-label">Password</label>
                  <div className="relative">
                    <input id="gv-password" name="password" className="gv-input pr-11" type={showPassword ? 'text' : 'password'} autoComplete="current-password"
                      value={password} onChange={(e) => setPassword(e.target.value)} required />
                    <button type="button" onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-mute hover:text-ink">
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                {mfaRequired && (
                  <div>
                    <label htmlFor="gv-totp" className="gv-label">Authenticator code</label>
                    <input id="gv-totp" className="gv-input gv-num font-mono tracking-[0.3em]" inputMode="numeric" autoComplete="one-time-code"
                      value={totp} onChange={(e) => setTotp(e.target.value)} placeholder="123456" required autoFocus />
                    <p className="mt-1.5 text-xs text-mute">Or enter a recovery code.</p>
                  </div>
                )}
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-[#E9B949]" />
                  <span>
                    <span className="block text-sm text-ink">Remember me</span>
                    <span className="block text-xs text-mute">Keeps your email here and keeps you signed in for 30 days on this device.</span>
                  </span>
                </label>
                <button type="submit" disabled={submitting || !identity || !password} className="gv-btn gv-btn-light w-full">
                  {submitting ? 'Signing in…' : 'Sign in'}
                  {!submitting && <ArrowRight className="h-4 w-4" />}
                </button>
              </form>

              <div className="mt-8 rounded-xl border border-line bg-panel px-4 py-3.5 text-sm text-mute">
                Tos Trade is <span className="text-ink">invite-only</span>. Ask your administrator for an account.
              </div>

              <InstallAppHint />

              {bootstrapAvailable && (
                <button type="button" onClick={() => { setMode('bootstrap'); setError(null); }}
                  className="mt-4 text-sm font-medium text-brand hover:underline">
                  First-time setup: create the owner account
                </button>
              )}
            </>
          ) : (
            <>
              <h2 className="font-display text-2xl font-semibold text-ink">Create the owner account</h2>
              <p className="mt-1.5 text-sm text-mute">One-time setup. This locks permanently after the first Super Admin is created.</p>
              <form onSubmit={submitBootstrap} className="mt-8 space-y-4">
                {error && (
                  <div role="alert" className="flex items-start gap-2 rounded-xl border border-down/40 bg-down/10 px-3.5 py-3 text-sm text-down">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}
                <div>
                  <label htmlFor="gv-boot-secret" className="gv-label">Setup secret</label>
                  <input id="gv-boot-secret" className="gv-input" type="password" value={bootSecret} onChange={(e) => setBootSecret(e.target.value)} required />
                </div>
                <div>
                  <label htmlFor="gv-boot-name" className="gv-label">Full name</label>
                  <input id="gv-boot-name" className="gv-input" value={bootName} onChange={(e) => setBootName(e.target.value)} required />
                </div>
                <div>
                  <label htmlFor="gv-boot-email" className="gv-label">Email</label>
                  <input id="gv-boot-email" className="gv-input" type="email" value={bootEmail} onChange={(e) => setBootEmail(e.target.value)} required />
                </div>
                <div>
                  <label htmlFor="gv-boot-password" className="gv-label">Password</label>
                  <input id="gv-boot-password" className="gv-input" type="password" value={bootPassword} onChange={(e) => setBootPassword(e.target.value)} required />
                  <p className="mt-1.5 text-xs text-mute">At least 10 characters with upper case, lower case and a number.</p>
                </div>
                <button type="submit" disabled={submitting} className="gv-btn gv-btn-primary w-full">
                  {submitting ? 'Creating…' : 'Create owner account'}
                </button>
                <button type="button" onClick={() => { setMode('login'); setError(null); }} className="w-full text-sm text-mute hover:text-ink">
                  Back to sign in
                </button>
              </form>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
