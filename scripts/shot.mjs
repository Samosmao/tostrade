// Local visual check: node scripts/shot.mjs <outDir> <path>[,<path>...]
// Starts the built app on a spare loopback port with throwaway secrets (no real DB needed for public screens).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

setTimeout(() => { console.error('shot: overall timeout'); process.exit(2); }, 90000).unref();

const out = process.argv[2] ?? '/tmp/gv-shots';
const paths = (process.argv[3] ?? '/login').split(',');
await mkdir(out, { recursive: true });
const port = 3217;
const base = `http://127.0.0.1:${port}`;
const secret = () => randomBytes(32).toString('hex');
const server = spawn(process.execPath, ['./node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)], {
  stdio: ['ignore', 'inherit', 'inherit'],
  env: {
    ...process.env,
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://shot:shot@127.0.0.1:5432/does_not_exist',
    AUTH_SECRET: secret(),
    APP_ENCRYPTION_KEY: secret(),
  },
});
try {
  for (let i = 0; i < 60; i += 1) {
    try { await fetch(base + '/login', { signal: AbortSignal.timeout(3000) }); console.log('server up'); break; } catch { await delay(500); }
  }
  // The service sandbox blocks launching snap Chromium; reuse the VPS's headless Chrome over CDP in an isolated context.
  const browser = await chromium.connectOverCDP(process.env.CDP_URL ?? 'http://127.0.0.1:9223');
  for (const [w, h, tag] of [[1440, 900, 'desktop'], [390, 844, 'mobile']]) {
    const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    if (process.env.MOCK_SESSION) {
      // Screenshot-only: pretend to be signed in. Market data still comes from the real feed.
      await page.route('**/api/auth/session', (r) => r.fulfill({ json: { authenticated: true, user: { username: 'preview', email: 'preview@goldvision.local', fullName: 'Preview', role: process.env.MOCK_SESSION } } }));
    }
    for (const p of paths) {
      await page.goto(base + p, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await delay(Number(process.env.SHOT_WAIT ?? 2500));
      const file = `${out}/${p.replace(/\W+/g, '_') || 'root'}_${tag}.png`;
      await page.screenshot({ path: file, fullPage: false });
      console.log('saved', file);
    }
    await context.close();
  }
  await browser.close(); // over CDP this only disconnects; the shared Chrome keeps running
} finally {
  server.kill('SIGTERM');
}
