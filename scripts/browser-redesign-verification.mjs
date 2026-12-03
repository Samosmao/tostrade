import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

import { qaAdmin, qaServerEnvironment } from './qa-env.mjs';

const password = process.env.GOLDVISION_QA_PASSWORD;
assert.ok(password, 'Supply the password for the disposable QA Super Admin fixture.');
const output = path.resolve(process.argv[2] ?? '../GoldVision audit');
await mkdir(output, { recursive: true });

const port = 3216;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [
  './node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port),
], {
  windowsHide: true,
  stdio: 'inherit',
  env: qaServerEnvironment(port),
});

const sizes = [[1440, 900], [768, 1024], [390, 844]];
const trading = [
  ['overview', 'Overview', /Executive Trading Intelligence/],
  ['chart', 'Chart Workspace', /Chart Workspace/],
  ['signals', 'Technical Signals', /Deterministic Technical Signal Engine/],
  ['strategy', 'Strategy Builder', /Flexible Trading Strategy Builder/],
  ['ai', 'AI Analysis', /Quantitative XAU\/USD Analysis Assistant/],
  ['insights', 'Market Insights', /Quantitative Market Insights/],
  ['history', 'Signal History', /Local Proposed Signal History/],
  ['settings', 'Settings', /Platform Settings/],
];
const administration = [
  ['overview', 'Overview'],
  ['users', 'User Accounts'],
  ['api-keys', 'API Key Vault'],
  ['security', 'Security & MFA'],
  ['system', 'System Settings'],
];

async function ready() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch {
      // Wait for the local production server.
    }
    await delay(500);
  }
  throw new Error('The local QA server did not become ready.');
}

async function selectSection(page, label) {
  const menu = page.getByRole('button', { name: 'Toggle navigation menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation', { name: 'Trading workspace' })
    .getByRole('button', { name: new RegExp(`^${label}`) }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function capture(page, name, width, height) {
  const measured = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  assert.ok(measured.scrollWidth <= measured.width + 1, `${name} overflows at ${width}px`);
  await page.screenshot({ path: path.join(output, `security-after-${name}-${width}x${height}.jpg`), quality: 88, animations: 'disabled' });
}

let browser;
try {
  await ready();
  browser = await chromium.launch({
    executablePath: process.env.GOLDVISION_QA_CHROME
      ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });
  for (const [width, height] of sizes) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(base);
      await page.getByRole('button', { name: 'Unlock Trading Terminal' }).waitFor();
      await capture(page, 'login', width, height);
      await page.locator('#gv-username').fill(qaAdmin);
      await page.locator('#gv-password').fill(password);
      await page.getByRole('button', { name: 'Unlock Trading Terminal' }).click();
      await page.getByTestId('topnav-super-admin-link').waitFor();

      for (const [name, label, heading] of trading) {
        await selectSection(page, label);
        await page.getByRole('heading', { level: 1, name: heading }).waitFor();
        if (name === 'overview' || name === 'chart') {
          await page.locator('main canvas').first().waitFor();
          await page.getByTestId('topnav-demo-price-badge').waitFor();
        }
        await capture(page, name, width, height);
        if (name === 'chart') {
          const toolbar = page.getByRole('group', { name: 'Drawing tools' });
          const fits = await toolbar.evaluate((node) => node.scrollWidth <= node.clientWidth + 1);
          assert.ok(fits, `Drawing toolbar overflows at ${width}px`);
          const trigger = page.getByRole('button', { name: 'Indicators & Structure' });
          await trigger.click();
          const manager = page.getByRole('dialog', { name: /Technical Indicators/ });
          await manager.waitFor();
          await capture(page, 'indicators', width, height);
          const ema = manager.getByRole('button', { name: 'EMA 9 (Fast)', exact: true });
          const initial = await ema.getAttribute('aria-pressed');
          await ema.click();
          assert.notEqual(await ema.getAttribute('aria-pressed'), initial);
          await ema.click();
          assert.equal(await ema.getAttribute('aria-pressed'), initial);
          await page.keyboard.press('Escape');
          await manager.waitFor({ state: 'hidden' });
          assert.ok(await trigger.evaluate((button) => document.activeElement === button));
        }
      }

      for (const [section, title] of administration) {
        await page.goto(`${base}/super-admin/${section}`);
        await page.getByRole('heading', { level: 1, name: title, exact: true }).waitFor();
        await page.getByTestId(`super-admin-nav-${section}`).waitFor();
        await page.waitForLoadState('networkidle');
        await capture(page, `admin-${section}`, width, height);
        if (section === 'overview' && width === 1440) {
          const theme = page.getByRole('button', { name: 'Toggle theme' });
          await theme.click();
          await page.locator('html.dark').waitFor({ state: 'attached' });
          await capture(page, 'admin-overview-dark', width, height);
          await theme.click();
          await page.locator('html.dark').waitFor({ state: 'detached' });
        }
      }

      assert.deepEqual(errors, []);
      console.log(`PASS ${width}x${height} · Login, eight trading views, keyboard indicator dialog, five Super Admin views, drawing toolbar and no document overflow`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  server.kill();
}
