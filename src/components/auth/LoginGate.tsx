'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { LoginScreen } from './LoginScreen';
import { ChangePasswordScreen } from './ChangePasswordScreen';
import { LogoMark } from '@/components/brand/Logo';

export interface AuthenticatedClientUser {
  id?: string;
  fullName?: string;
  email?: string;
  username: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'USER' | string;
  status?: string;
  mustChangePassword?: boolean;
}

interface AuthContextValue {
  authenticated: boolean;
  username: string | null;
  role: string | null;
  user: AuthenticatedClientUser | null;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  authenticated: false,
  username: null,
  role: null,
  user: null,
  logout: async () => {},
  refreshSession: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

export function FullScreenLoader({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="grid min-h-screen place-items-center bg-canvas">
      <div className="flex flex-col items-center gap-4 text-sm text-mute">
        <div className="relative grid h-16 w-16 place-items-center">
          <div className="absolute inset-0 rounded-full border-2 border-brand/20 border-t-brand animate-spin" />
          <LogoMark className="h-8 w-8" />
        </div>
        <span className="text-xs font-medium tracking-wide text-mute">{label}</span>
      </div>
    </div>
  );
}

/**
 * Who was signed in last time on this phone: name and role only, never a password or a token. It lets the app
 * open at once; the server is still asked on every start and every request, and has the final word.
 */
const LAST_USER_KEY = 'tostrade_last_user_v1';
function readLastUser(): AuthenticatedClientUser | null {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_USER_KEY) ?? 'null') as AuthenticatedClientUser | null;
    return raw && typeof raw.username === 'string' && typeof raw.role === 'string' ? raw : null;
  } catch { return null; }
}
function saveLastUser(u: AuthenticatedClientUser | null): void {
  try {
    if (u) localStorage.setItem(LAST_USER_KEY, JSON.stringify({ id: u.id, fullName: u.fullName, email: u.email, username: u.username, role: u.role, status: u.status, mustChangePassword: Boolean(u.mustChangePassword) }));
    else localStorage.removeItem(LAST_USER_KEY);
  } catch { /* private mode: the app simply waits for the server */ }
}

/** Renders children only for a signed-in user; otherwise shows the sign-in screen in place. */
export function LoginGate({ children }: { children: React.ReactNode }) {
  const [checking, setChecking] = useState(true);
  const [user, setUser] = useState<AuthenticatedClientUser | null>(null);
  const [bootstrapAvailable, setBootstrapAvailable] = useState(false);

  const fetchSession = useCallback(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const r = await fetch('/api/auth/session', { cache: 'no-store', signal: controller.signal });
      const data = (await r.json()) as {
        authenticated?: boolean;
        bootstrapAvailable?: boolean;
        user?: AuthenticatedClientUser | null;
      };
      setBootstrapAvailable(Boolean(data.bootstrapAvailable));
      const signedIn = data.authenticated && data.user ? data.user : null;
      setUser(signedIn);
      saveLastUser(signedIn);
    } catch {
      // Network error on first check: show sign-in; the form reports errors itself.
    } finally {
      clearTimeout(timer);
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    // Open with the last signed-in user while the server answers; a session that has ended switches to sign-in.
    const last = readLastUser();
    if (last) { setUser(last); setChecking(false); }
    void fetchSession();
  }, [fetchSession]);

  const logout = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    saveLastUser(null);
    setUser(null);
    await fetchSession();
  }, [fetchSession]);

  if (checking) return <FullScreenLoader label="Loading..." />;

  if (!user) {
    return (
      <LoginScreen
        bootstrapAvailable={bootstrapAvailable}
        onAuthenticated={(u) => {
          setUser(u);
          saveLastUser(u);
          setBootstrapAvailable(false);
        }}
      />
    );
  }

  if (user.mustChangePassword) {
    return (
      <ChangePasswordScreen
        user={user}
        onChanged={(updated) => {
          setUser(updated);
          saveLastUser(updated);
        }}
        onLogout={logout}
      />
    );
  }

  return (
    <AuthContext.Provider
      value={{
        authenticated: true,
        username: user.email ?? user.username ?? null,
        role: user.role ?? null,
        user,
        logout,
        refreshSession: fetchSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
