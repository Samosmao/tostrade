'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Laptop, Loader2, LogOut, RefreshCw, RotateCcw, ShieldCheck, Smartphone } from 'lucide-react';
import { NoticeBar, ROLE_NAME, ago, exact, type Notice } from '../ui';

interface SecurityData {
  securityPosture: {
    passwordHashingAlgorithm: string;
    secretVaultCipher: string;
    csrfProtection: string;
    sessionStorage: string;
    currentAdminMfaEnabled: boolean;
    encryptedProviderKeysCount: number;
    brokerAutoExecutionStatus: string;
  };
  activeSessions: Array<{
    id: string;
    userEmail: string;
    userFullName: string;
    userRole: string;
    ipAddress: string | null;
    createdAt: string;
    lastSeenAt: string;
    isCurrentSession: boolean;
  }>;
}

function Card({ icon, title, hint, aside, children }: { icon: React.ReactNode; title: string; hint: string; aside?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className="gv-card overflow-hidden">
      <div className="flex items-start justify-between gap-3 px-4 py-4 sm:px-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">{icon}</div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-mute">{hint}</p>
          </div>
        </div>
        {aside}
      </div>
      {children && <div className="border-t border-line px-4 py-4 sm:px-5">{children}</div>}
    </section>
  );
}

/** Security: your own two-step sign-in, who is signed in right now, and how secrets are protected. */
export function SecuritySection() {
  const [data, setData] = useState<SecurityData | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [enrollment, setEnrollment] = useState<{ secretBase32: string; otpauthUri: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState('');
  const [confirm, setConfirm] = useState<'' | 'rotate' | 'signout'>('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/super-admin/security', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as SecurityData | null;
      if (res.ok && json?.securityPosture) { setData(json); setLoadError(false); } else setLoadError(true);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!confirm) return; const t = setTimeout(() => setConfirm(''), 4000); return () => clearTimeout(t); }, [confirm]);

  const act = async (payload: Record<string, unknown>) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/super-admin/security', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const json = (await res.json().catch(() => null)) as { enrollment?: { secretBase32: string; otpauthUri: string }; recoveryCodes?: string[]; message?: string; error?: string } | null;
      if (!res.ok) { setNotice({ type: 'error', text: json?.error ?? 'That did not work. Try again.' }); return; }
      if (json?.enrollment) setEnrollment(json.enrollment);
      if (json?.recoveryCodes) { setRecoveryCodes(json.recoveryCodes); setEnrollment(null); setTotpCode(''); }
      if (json?.message) setNotice({ type: 'success', text: json.message });
      await load();
    } catch {
      setNotice({ type: 'error', text: 'Could not reach the server.' });
    } finally {
      setBusy(false);
    }
  };

  const copy = async (what: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(''), 2000); } catch { /* copy by hand */ }
  };
  /** Tap once to arm, again to run: these two cannot be undone. */
  const twice = (key: 'rotate' | 'signout', run: () => void) => () => { if (confirm !== key) { setConfirm(key); return; } setConfirm(''); run(); };

  if (!data) {
    return loading ? <p className="flex items-center gap-2 text-sm text-mute"><Loader2 className="h-4 w-4 animate-spin" /> Loading security</p> : (
      <div className="gv-card flex flex-wrap items-center justify-between gap-3 p-5">
        <p role="alert" className="text-sm text-down">Security details could not be loaded.</p>
        <button type="button" onClick={() => void load()} className="gv-btn gv-btn-ghost h-9 px-3 text-[13px]"><RefreshCw className="h-3.5 w-3.5" /> Try again</button>
      </div>
    );
  }

  const p = data.securityPosture;
  const mfa = p.currentAdminMfaEnabled;
  const sessions = data.activeSessions ?? [];
  const others = sessions.filter((s) => !s.isCurrentSession).length;
  const codeOk = /^\d{6}$/.test(totpCode);

  return (
    <div className="space-y-4" data-testid="super-admin-security-section">
      <NoticeBar notice={notice} onClose={() => setNotice(null)} />
      {loadError && <p role="alert" className="text-xs text-down">The latest details could not be loaded; showing the last ones.</p>}

      <Card icon={<Smartphone className="h-4 w-4" />} title="Two-step sign-in" hint="After your password, sign-in asks for a 6-digit code from an authenticator app on your phone."
        aside={<span className={`gv-chip shrink-0 ${mfa ? 'gv-chip-up' : 'gv-chip-mute'}`}>{mfa ? 'On' : 'Off'}</span>}>
        {!mfa && !enrollment && (
          <button type="button" data-testid="btn-enroll-mfa" disabled={busy} onClick={() => void act({ action: 'ENROLL_TOTP_MFA' })} className="gv-btn gv-btn-light h-10 px-4 text-sm">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} Turn on two-step sign-in
          </button>
        )}
        {!mfa && enrollment && (
          <div className="space-y-4">
            <ol className="space-y-3 text-sm text-ink">
              <li>
                <p><span className="mr-2 text-mute">1.</span>Add this key to Google Authenticator, Authy or 1Password.</p>
                <div className="mt-2 flex items-center gap-2 rounded-xl bg-raised/60 p-3">
                  <code className="min-w-0 flex-1 break-all font-mono text-sm tracking-wider text-brand">{enrollment.secretBase32}</code>
                  <button type="button" onClick={() => void copy('secret', enrollment.secretBase32)} className="gv-btn gv-btn-ghost h-8 shrink-0 px-2.5 text-xs">{copied === 'secret' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied === 'secret' ? 'Copied' : 'Copy'}</button>
                </div>
                <a href={enrollment.otpauthUri} className="mt-2 inline-block text-xs font-medium text-brand hover:underline">On this phone? Open in your authenticator app</a>
              </li>
              <li>
                <p><span className="mr-2 text-mute">2.</span>Type the 6-digit code the app shows.</p>
                <div className="mt-2 flex gap-2">
                  <input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={totpCode} onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))} placeholder="123456" aria-label="6-digit code" className="gv-input gv-num h-11 w-36 font-mono text-base tracking-[0.3em]" />
                  <button type="button" disabled={busy || !codeOk} onClick={() => void act({ action: 'CONFIRM_TOTP_MFA', totpSecretBase32: enrollment.secretBase32, totpCode })} className="gv-btn gv-btn-light h-11 px-4 text-sm">Confirm</button>
                </div>
              </li>
            </ol>
          </div>
        )}
        {mfa && (
          <div>
            <p className="text-xs leading-relaxed text-mute">To turn it off, enter a current code from your authenticator app.</p>
            <div className="mt-2 flex gap-2">
              <input type="text" inputMode="numeric" autoComplete="one-time-code" aria-label="Current code" maxLength={6} value={totpCode} onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))} placeholder="123456" className="gv-input gv-num h-10 w-32 font-mono tracking-[0.3em]" />
              <button type="button" disabled={busy || !codeOk} onClick={() => void act({ action: 'DISABLE_TOTP_MFA', totpCode })} className="gv-btn gv-btn-ghost h-10 px-4 text-sm text-down">Turn off</button>
            </div>
          </div>
        )}
        {recoveryCodes && (
          <div className="mt-4 rounded-xl border border-brand/30 bg-brand/10 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-ink">Recovery codes</p>
              <button type="button" onClick={() => void copy('codes', recoveryCodes.join('\n'))} className="gv-btn gv-btn-ghost h-8 px-2.5 text-xs">{copied === 'codes' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied === 'codes' ? 'Copied' : 'Copy all'}</button>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-mute">Shown once. Each code signs you in one time if you lose your phone. Keep them somewhere safe.</p>
            <div className="mt-3 grid grid-cols-2 gap-1.5 font-mono text-xs text-ink">
              {recoveryCodes.map((code) => <div key={code} className="rounded-lg bg-panel px-2.5 py-1.5 text-center">{code}</div>)}
            </div>
          </div>
        )}
      </Card>

      <section className="gv-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
          <div className="flex min-w-0 items-start gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand"><Laptop className="h-4 w-4" /></div>
            <div>
              <h2 className="text-sm font-semibold text-ink">Signed in now</h2>
              <p className="mt-0.5 text-xs text-mute">{sessions.length} {sessions.length === 1 ? 'device' : 'devices'} across all members.</p>
            </div>
          </div>
          <button type="button" disabled={busy || others === 0} onClick={twice('signout', () => void act({ action: 'REVOKE_ALL_NON_CURRENT_SESSIONS' }))}
            className={`gv-btn h-9 px-3 text-xs ${confirm === 'signout' ? 'bg-down text-white' : 'gv-btn-ghost'}`}>
            <LogOut className="h-3.5 w-3.5" /> {confirm === 'signout' ? 'Tap again to confirm' : 'Sign out everyone else'}
          </button>
        </div>
        <ul className="divide-y divide-line border-t border-line">
          {sessions.length === 0 && <li className="px-5 py-6 text-center text-sm text-mute">Nobody is signed in.</li>}
          {sessions.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm text-ink">{s.userFullName || s.userEmail}</span>
                  {s.isCurrentSession && <span className="gv-chip gv-chip-brand shrink-0">This device</span>}
                </div>
                <p className="truncate text-xs text-mute">{s.userEmail} · {ROLE_NAME[s.userRole] ?? s.userRole}</p>
              </div>
              <div className="shrink-0 text-right text-xs text-mute">
                <p title={exact(s.lastSeenAt)}>Active {ago(s.lastSeenAt)}</p>
                <p className="mt-0.5 font-mono text-[11px]">{s.ipAddress ?? 'unknown'}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <Card icon={<KeyRound className="h-4 w-4" />} title="Stored keys" hint={`${p.encryptedProviderKeysCount} key${p.encryptedProviderKeysCount === 1 ? '' : 's'} kept encrypted. Re-encrypting writes them again with the current master key; nothing changes for members.`}>
        <button type="button" data-testid="btn-rotate-vault-keys" disabled={busy} onClick={twice('rotate', () => void act({ action: 'ROTATE_VAULT_SECRETS' }))}
          className={`gv-btn h-10 px-4 text-sm ${confirm === 'rotate' ? 'bg-brand text-canvas' : 'gv-btn-ghost'}`}>
          <RotateCcw className="h-4 w-4" /> {confirm === 'rotate' ? 'Tap again to re-encrypt' : 'Re-encrypt stored keys'}
        </button>
      </Card>

      <section className="gv-card overflow-hidden">
        <div className="px-4 py-4 sm:px-5">
          <h2 className="text-sm font-semibold text-ink">How the app is protected</h2>
          <p className="mt-0.5 text-xs text-mute">Built in. Nothing to set here.</p>
        </div>
        <dl className="divide-y divide-line border-t border-line text-sm">
          {[
            ['Passwords', p.passwordHashingAlgorithm],
            ['Stored keys', p.secretVaultCipher],
            ['Forged requests', p.csrfProtection],
            ['Sessions', p.sessionStorage],
            ['Auto trade', p.brokerAutoExecutionStatus],
          ].map(([k, v]) => (
            <div key={k} className="flex items-start justify-between gap-4 px-4 py-3 sm:px-5">
              <dt className="shrink-0 text-mute">{k}</dt>
              <dd className="min-w-0 break-words text-right text-ink">{v}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
