import { redirect } from 'next/navigation';

// Public landing page arrives in a later step; until then send visitors to sign in.
export default function Home() {
  redirect('/login');
}
