import type { Metadata } from 'next';
import type { NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { getAuthenticatedDatabaseActor } from '@/lib/security/auth';

/**
 * The admin installs as its own app (gold icon, opens in /admin), but only for a signed-in owner.
 * Anyone else who reaches an /admin address gets the ordinary Tos Trade app details, so "Add to Home Screen"
 * there makes the normal app. The shell repeats this in the browser for an owner who signs in on the page.
 */
async function ownerSignedIn(): Promise<boolean> {
  try {
    const jar = await cookies();
    // The session check reads the cookie (or a bearer header) from a request; hand it this page's cookies.
    const req = { cookies: { get: (name: string) => jar.get(name) }, headers: { get: () => null } } as unknown as NextRequest;
    const actor = await getAuthenticatedDatabaseActor(req);
    return actor?.user.role === 'SUPER_ADMIN';
  } catch {
    return false;
  }
}

export async function generateMetadata(): Promise<Metadata> {
  if (!(await ownerSignedIn())) return { title: 'Admin' };
  return {
    title: 'Admin',
    manifest: '/admin.webmanifest',
    appleWebApp: { capable: true, title: 'Tos Admin', statusBarStyle: 'black-translucent' },
    icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }], apple: '/icons/admin-apple-180.png' },
  };
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
