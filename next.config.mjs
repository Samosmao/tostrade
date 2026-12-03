import { PHASE_PRODUCTION_SERVER } from 'next/constants.js';
import { getServerEnv } from './src/lib/server-env.mjs';

/** One id per build. The app compares it with the server's so an installed app reloads after a deploy. */
const BUILD = process.env.TOS_BUILD || Date.now().toString(36);
// Build workers load this file again; they inherit the same id through the environment.
process.env.TOS_BUILD = BUILD;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  generateBuildId: async () => BUILD,
  env: { TOS_BUILD: BUILD },
  poweredByHeader: false,
  async redirects() {
    return [
      { source: '/super-admin', destination: '/admin', permanent: false },
      { source: '/super-admin/overview', destination: '/admin', permanent: false },
      { source: '/super-admin/:section', destination: '/admin/:section', permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
          },
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
        ],
      },
      {
        // The browser must always re-check the service worker so app updates are picked up.
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/api/(.*)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-store, max-age=0',
          },
        ],
      },
    ];
  },
};

export default function config(phase) {
  if (phase === PHASE_PRODUCTION_SERVER && process.env.NEXT_PHASE !== 'phase-production-build') {
    getServerEnv();
  }
  return nextConfig;
}
