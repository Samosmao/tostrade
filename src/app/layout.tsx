import type { Metadata, Viewport } from 'next';
import { Inter, Sora, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { QueryProvider } from '@/components/providers/QueryProvider';
import { InstallBanner, PwaRegister } from '@/components/pwa/InstallApp';

// Self-hosted at build time: no request to Google from the visitor's browser.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const sora = Sora({ subsets: ['latin'], weight: ['500', '600', '700'], variable: '--font-sora', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Tos Trade · Gold and bitcoin signals and analysis', template: '%s · Tos Trade' },
  description:
    'Real-time gold and bitcoin prices, AI market analysis and trade signals with entry, stop loss and take profit. Invite-only.',
  applicationName: 'Tos Trade',
  // Written out here, not left to file conventions, so the admin area can install as its own app (see app/admin/layout.tsx).
  manifest: '/manifest.webmanifest',
  icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }], apple: '/icons/apple-180.png' },
  appleWebApp: { capable: true, title: 'Tos Trade', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: '#060708',
  colorScheme: 'dark',
  // Lets the app draw under the iPhone status bar and home indicator; the shell pads itself with the safe areas.
  viewportFit: 'cover',
  width: 'device-width',
  initialScale: 1,
  // Stops iPhone from zooming in when an input is tapped (pinch zoom still works on iOS).
  maximumScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`dark ${inter.variable} ${sora.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="min-h-screen bg-canvas font-sans text-ink antialiased">
        <PwaRegister />
        <QueryProvider>{children}</QueryProvider>
        <InstallBanner />
      </body>
    </html>
  );
}
