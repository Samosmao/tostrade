'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { FullScreenLoader, LoginGate, useAuth } from '@/components/auth/LoginGate';

function Forward() {
  const { role } = useAuth();
  const router = useRouter();
  useEffect(() => {
    const next = new URLSearchParams(window.location.search).get('next');
    // Only same-site paths are accepted as a return target.
    const safe = next && next.startsWith('/') && !next.startsWith('//') ? next : null;
    router.replace(safe ?? (role === 'SUPER_ADMIN' ? '/admin' : '/app'));
  }, [role, router]);
  return <FullScreenLoader label="Opening your desk" />;
}

export function LoginRedirect() {
  return (
    <LoginGate>
      <Forward />
    </LoginGate>
  );
}
