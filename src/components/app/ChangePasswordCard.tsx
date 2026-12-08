'use client';

import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, KeyRound } from 'lucide-react';
import { useAuth } from '@/components/auth/LoginGate';

export function ChangePasswordCard() {
  const { refreshSession } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setOkMsg(null);
    if (newPassword.length < 10) {
      setError('New password must be at least 10 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('New password must be different from your current password.');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error ?? 'Could not update password.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setOkMsg('Password updated successfully.');
      void refreshSession();
      setTimeout(() => setOkMsg(null), 3500);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="gv-card px-5 py-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-mute">
          <KeyRound className="h-3.5 w-3.5 text-brand" /> Change Password
        </h2>
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] text-mute hover:text-ink"
        >
          {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          {show ? 'Hide' : 'Show'}
        </button>
      </div>

      <form onSubmit={onSubmit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="set-cur-pw" className="mb-1 block text-[11px] text-mute">Current password</label>
            <input
              id="set-cur-pw"
              type={show ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="gv-input h-9 w-full text-xs"
              placeholder="Current password"
            />
          </div>
          <div>
            <label htmlFor="set-new-pw" className="mb-1 block text-[11px] text-mute">New password (10+ chars)</label>
            <input
              id="set-new-pw"
              type={show ? 'text' : 'password'}
              required
              minLength={10}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="gv-input h-9 w-full text-xs"
              placeholder="New password"
            />
          </div>
          <div>
            <label htmlFor="set-cfm-pw" className="mb-1 block text-[11px] text-mute">Confirm new password</label>
            <input
              id="set-cfm-pw"
              type={show ? 'text' : 'password'}
              required
              minLength={10}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="gv-input h-9 w-full text-xs"
              placeholder="Confirm password"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1 text-xs">
            {error && (
              <p role="alert" className="flex items-center gap-1.5 text-down">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" /> {error}
              </p>
            )}
            {okMsg && (
              <p role="status" className="flex items-center gap-1.5 text-up">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {okMsg}
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="gv-btn gv-btn-primary h-8 px-4 text-xs font-semibold disabled:opacity-60"
          >
            {saving ? 'Updatingâ€¦' : 'Update password'}
          </button>
        </div>
      </form>
    </div>
  );
}
