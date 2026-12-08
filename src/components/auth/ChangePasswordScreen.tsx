'use client';

import React, { useState } from 'react';
import { AlertCircle, ArrowRight, Eye, EyeOff, KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import type { AuthenticatedClientUser } from './LoginGate';

export function ChangePasswordScreen({
  user,
  onChanged,
  onLogout,
}: {
  user: AuthenticatedClientUser;
  onChanged: (updated: AuthenticatedClientUser) => void;
  onLogout: () => Promise<void>;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 10) {
      setError('New password must be at least 10 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('New password must be different from your temporary password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      const data = (await res.json()) as { ok?: boolean; user?: AuthenticatedClientUser; error?: string };
      if (!res.ok || !data.ok || !data.user) {
        setError(data.error ?? 'Could not update password.');
        return;
      }
      onChanged({ ...data.user, mustChangePassword: false });
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-screen place-items-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex items-center justify-between">
          <Logo />
          <button type="button" onClick={() => void onLogout()} className="gv-btn gv-btn-ghost h-8 px-3 text-xs">
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>

        <div className="gv-card p-6 sm:p-7">
          <div className="mb-5 flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-brand/30 bg-brand/10 text-brand">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-lg font-semibold text-ink">Set your new password</h1>
              <p className="mt-1 text-xs leading-relaxed text-mute">
                Signed in as <span className="font-medium text-ink">{user.email ?? user.username}</span>. Your admin gave you a temporary password â€” please create your own private password before continuing.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="temp-pw" className="mb-1.5 block text-xs font-medium text-mute">
                Temporary password
              </label>
              <div className="relative">
                <input
                  id="temp-pw"
                  type={show ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="gv-input w-full pr-10"
                  placeholder="Enter temporary password"
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  aria-label={show ? 'Hide passwords' : 'Show passwords'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-mute hover:text-ink"
                >
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="new-pw" className="mb-1.5 block text-xs font-medium text-mute">
                New password (at least 10 characters)
              </label>
              <input
                id="new-pw"
                type={show ? 'text' : 'password'}
                required
                minLength={10}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="gv-input w-full"
                placeholder="Create a strong new password"
              />
            </div>

            <div>
              <label htmlFor="confirm-pw" className="mb-1.5 block text-xs font-medium text-mute">
                Confirm new password
              </label>
              <input
                id="confirm-pw"
                type={show ? 'text' : 'password'}
                required
                minLength={10}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="gv-input w-full"
                placeholder="Re-enter your new password"
              />
            </div>

            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-lg border border-down/30 bg-down/10 px-3 py-2 text-xs text-down">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="gv-btn gv-btn-primary w-full justify-center py-2.5 text-sm font-semibold disabled:opacity-60"
            >
              {submitting ? 'Updating passwordâ€¦' : 'Save new password & continue'}
              {!submitting && <ArrowRight className="h-4 w-4" />}
            </button>

            <p className="flex items-center justify-center gap-1.5 text-[11px] text-mute">
              <ShieldCheck className="h-3.5 w-3.5 text-up" /> Encrypted with Argon2id Â· You can change it anytime in Settings
            </p>
          </form>
        </div>
      </div>
    </div>
  );
}
