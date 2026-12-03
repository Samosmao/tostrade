import type { Metadata } from 'next';
import { LoginRedirect } from './LoginRedirect';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  return <LoginRedirect />;
}
