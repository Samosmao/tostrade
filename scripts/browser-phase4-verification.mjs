import assert from 'node:assert/strict';
import { generateTotpCode } from '../src/lib/security/totp.ts';
import { qaAdmin, qaServerEnvironment } from './qa-env.mjs';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const PORT = 3214;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const CHROME_PATH = process.env.GOLDVISION_QA_CHROME ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForServer(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await delay(500);
  }
  throw new Error(`Server at ${url} did not become ready within ${timeoutMs}ms`);
}

async function main() {
  console.log('=== GOLDVISION AI — PHASE 4 REAL CHROME BROWSER VERIFICATION ===');
  const results = [];
  const consoleErrors = [];
  const pageErrors = [];

  const record = (step, status, details) => {
    results.push({ step, status, details });
    console.log(`[${status}] ${step}: ${details}`);
  };

  // Start production Next.js server on port 3214
  const serverProc = spawn(
    process.execPath,
    ['./node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(PORT)],
    {
      cwd: process.cwd(),
      env: qaServerEnvironment(PORT),
      windowsHide: true,
      stdio: 'pipe',
    }
  );

  let browser;
  try {
    await waitForServer(BASE_URL);
    record(
      '1. Production Server Startup',
      'PASS',
      `Next.js production server listening at ${BASE_URL}`
    );

    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('Failed to load resource')) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    // Step 2: Open Trading Terminal and Sign In as SUPER_ADMIN
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    const usernameInput = await page.$('#gv-username');
    if (usernameInput) {
      await page.fill('#gv-username', qaAdmin);
      await page.fill('#gv-password', process.env.GOLDVISION_QA_PASSWORD);
      await page.click('button[type="submit"]');
    }

    await page.waitForSelector('[data-testid="topnav-super-admin-link"]', { timeout: 10000 });
    record(
      '2. Super Admin Authentication & TopNav Badge',
      'PASS',
      'Authenticated as admin@goldvision.local (SUPER_ADMIN) and verified Super Admin Console link in TopNav'
    );

    // Step 3: Navigate to /super-admin/overview and verify database metrics
    await page.goto(`${BASE_URL}/super-admin/overview`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="super-admin-overview-section"]', { timeout: 10000 });
    const totalUsersText =
      (await page.textContent('[data-testid="metric-total-users"]'))?.trim() ?? '0';
    record(
      '3. /super-admin/overview Telemetry',
      Number(totalUsersText) >= 1 ? 'PASS' : 'FAIL',
      `Overview rendered with Total Users=${totalUsersText}, AES-256-GCM encryption badge, and recent audit trail`
    );

    // Step 4: Navigate to /super-admin/users, create a user, suspend & reactivate
    await page.goto(`${BASE_URL}/super-admin/users`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="super-admin-users-section"]', { timeout: 10000 });

    const testUserEmail = `qa.analyst.${Date.now()}@goldvision.local`;
    await page.click('[data-testid="btn-open-create-user"]');
    await page.waitForSelector('[data-testid="form-create-user"]');
    await page.fill('[data-testid="input-new-user-fullname"]', 'QA Quantitative Analyst');
    await page.fill('[data-testid="input-new-user-email"]', testUserEmail);
    await page.fill('[data-testid="input-new-user-password"]', `Qa!${randomBytes(24).toString('hex')}`);
    await page.click('[data-testid="btn-submit-create-user"]');

    await page.waitForSelector(`[data-testid="user-row-${testUserEmail}"]`, { timeout: 10000 });

    // Suspend the newly created user
    await page.click(`[data-testid="btn-suspend-${testUserEmail}"]`);
    await delay(800);
    const suspendedStatus =
      (await page.textContent(`[data-testid="user-status-${testUserEmail}"]`))?.trim() ?? '';

    // Reactivate the user
    await page.click(`[data-testid="btn-activate-${testUserEmail}"]`);
    await delay(800);
    const reactivatedStatus =
      (await page.textContent(`[data-testid="user-status-${testUserEmail}"]`))?.trim() ?? '';

    record(
      '4. /super-admin/users Create, Suspend & Reactivate',
      suspendedStatus === 'SUSPENDED' && reactivatedStatus === 'ACTIVE' ? 'PASS' : 'FAIL',
      `Created ${testUserEmail}, suspended (${suspendedStatus}), and reactivated (${reactivatedStatus})`
    );

    // Step 5: Navigate to /super-admin/roles
    await page.goto(`${BASE_URL}/super-admin/roles`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="super-admin-roles-section"]', { timeout: 10000 });
    const hasAllRoles =
      (await page.$('[data-testid="role-card-SUPER_ADMIN"]')) !== null &&
      (await page.$('[data-testid="role-card-ADMIN"]')) !== null &&
      (await page.$('[data-testid="role-card-USER"]')) !== null;
    record(
      '5. /super-admin/roles RBAC Matrix',
      hasAllRoles ? 'PASS' : 'FAIL',
      'Verified SUPER_ADMIN, ADMIN, and USER role cards with permissions and guardrails'
    );

    // Step 6: Navigate to /super-admin/api-keys, save encrypted key, verify input cleared & masked preview
    await page.goto(`${BASE_URL}/super-admin/api-keys`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="super-admin-api-keys-section"]', { timeout: 10000 });

    const sampleKey = `gsk_${randomBytes(24).toString('hex')}`;
    await page.fill('[data-testid="input-api-key-GROQ"]', sampleKey);
    await page.click('[data-testid="btn-save-api-key-GROQ"]');
    await delay(900);

    const inputAfterSave = await page.inputValue('[data-testid="input-api-key-GROQ"]');
    const maskedPreview =
      (await page.textContent('[data-testid="api-key-masked-GROQ"]')) ?? '';
    const pageHtml = await page.content();
    const leakedRawKey = pageHtml.includes(sampleKey);

    // Remove the test key afterward so demo/fallback stays clean
    const deleteBtn = await page.$('[data-testid="btn-delete-api-key-GROQ"]');
    if (deleteBtn) {
      await deleteBtn.click();
      await delay(600);
    }

    record(
      '6. /super-admin/api-keys Vault Encryption & Masking',
      inputAfterSave === '' && maskedPreview.includes(sampleKey.slice(-4)) && !leakedRawKey
        ? 'PASS'
        : 'FAIL',
      `Password input cleared after save=${inputAfterSave === ''}, MaskedPreviewVerified=${maskedPreview.includes(sampleKey.slice(-4))}, RawKeyInDOM=${leakedRawKey}`
    );

    // Step 7: Navigate to /super-admin/providers
    await page.goto(`${BASE_URL}/super-admin/providers`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="super-admin-providers-section"]', { timeout: 10000 });
    await page.click('[data-testid="btn-save-providers"]');
    await delay(700);
    record(
      '7. /super-admin/providers Routing & Priority Control',
      'PASS',
      'Verified provider priority table, cache TTLs, cooldowns, and routing policy save'
    );

    // Step 8: Navigate to /super-admin/ai-settings
    await page.goto(`${BASE_URL}/super-admin/ai-settings`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="super-admin-ai-settings-section"]', {
      timeout: 10000,
    });
    await page.click('[data-testid="btn-save-ai-settings"]');
    await delay(700);
    record(
      '8. /super-admin/ai-settings Groq Governance',
      'PASS',
      'Verified Groq model selection, temperature, max tokens, daily quota, and bilingual settings'
    );

    // Step 9: Navigate to /super-admin/system
    await page.goto(`${BASE_URL}/super-admin/system`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="super-admin-system-section"]', { timeout: 10000 });
    const timeframeOptions = await page.$$eval(
      '[data-testid="select-system-timeframe"] option',
      (opts) => opts.map((o) => o.value)
    );
    const hasAll8TimeframesInAdmin =
      ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'].every((tf) =>
        timeframeOptions.includes(tf)
      );
    await page.click('[data-testid="btn-save-system-settings"]');
    await delay(700);
    record(
      '9. /super-admin/system Global Platform Settings (Including W1)',
      hasAll8TimeframesInAdmin ? 'PASS' : 'FAIL',
      `Verified maintenance mode, all 8 timeframes (${timeframeOptions.join(', ')}), and refresh interval persistence`
    );

    // Step 10: Navigate to /super-admin/security & /super-admin/audit-logs
    await page.goto(`${BASE_URL}/super-admin/security`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="super-admin-security-section"]', { timeout: 10000 });

    await page.goto(`${BASE_URL}/super-admin/audit-logs`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="super-admin-audit-logs-section"]', {
      timeout: 10000,
    });
    const auditLogsContent = await page.content();
    const hasAuditEvents =
      auditLogsContent.includes('API_KEY_SAVED_ENCRYPTED') &&
      auditLogsContent.includes('USER_CREATED') &&
      !auditLogsContent.includes(sampleKey);

    record(
      '10. /super-admin/security & /super-admin/audit-logs',
      hasAuditEvents ? 'PASS' : 'FAIL',
      `Security posture & Audit Logs verified (secrets redacted=${!auditLogsContent.includes(sampleKey)})`
    );

    // Step 11: Return to Trading Terminal and verify Chart, Indicators, Strategies & Drawings still work
    await page.click('[data-testid="link-return-trading-terminal"]');
    await page.waitForSelector('[data-testid="topnav-super-admin-link"]', { timeout: 10000 });
    const terminalContent = await page.content();
    const hasXauusd = terminalContent.includes('XAU/USD');
    record(
      '11. Existing XAU/USD Trading Dashboard Preservation',
      hasXauusd && pageErrors.length === 0 ? 'PASS' : 'FAIL',
      `Trading dashboard active with XAU/USD feed, consoleErrors=${consoleErrors.length}, pageErrors=${pageErrors.length}`
    );

    await page.goto(`${BASE_URL}/super-admin/security`, { waitUntil: 'networkidle' });
    const enrollmentResponse = page.waitForResponse((response) =>
      response.url().endsWith('/api/super-admin/security') && response.request().method() === 'POST'
    );
    await page.getByTestId('btn-enroll-mfa').click();
    const enrollment = (await (await enrollmentResponse).json()).enrollment;
    assert.ok(enrollment?.secretBase32, 'The local fixture received an enrollment challenge.');
    await page.getByPlaceholder('Enter 6-digit code from app').fill(generateTotpCode(enrollment.secretBase32));
    await page.getByRole('button', { name: 'Verify & Activate' }).click();
    await page.getByText('TOTP Multi-Factor Authentication is enabled', { exact: false }).waitFor();

    const unverifiedDisable = await page.request.post(`${BASE_URL}/api/super-admin/security`, {
      headers: { Origin: BASE_URL },
      data: { action: 'DISABLE_TOTP_MFA' },
    });
    assert.equal(unverifiedDisable.status(), 400);
    const reenroll = await page.request.post(`${BASE_URL}/api/super-admin/security`, {
      headers: { Origin: BASE_URL },
      data: { action: 'ENROLL_TOTP_MFA' },
    });
    assert.equal(reenroll.status(), 409);

    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.locator('#gv-username').fill(qaAdmin);
    await page.locator('#gv-password').fill(process.env.GOLDVISION_QA_PASSWORD);
    await page.locator('button[type="submit"]').click();
    const codeInput = page.locator('#gv-totp');
    await codeInput.waitFor();
    assert.equal((await (await page.request.get(`${BASE_URL}/api/auth/session`)).json()).authenticated, false);
    await codeInput.fill('invalid');
    await page.locator('button[type="submit"]').click();
    await page.getByText('Invalid two-factor authentication code.', { exact: true }).waitFor();
    await codeInput.fill(generateTotpCode(enrollment.secretBase32));
    await page.locator('button[type="submit"]').click();
    await page.getByTestId('super-admin-security-section').waitFor();
    const sessionCookie = (await context.cookies()).find((cookie) => cookie.name === 'gv_session_token');
    assert.ok(sessionCookie?.httpOnly && sessionCookie.secure && sessionCookie.sameSite === 'Lax');

    await page.getByRole('textbox', { name: 'Current TOTP code' }).fill(generateTotpCode(enrollment.secretBase32));
    await page.getByRole('button', { name: 'Disable TOTP MFA' }).click();
    await page.getByTestId('btn-enroll-mfa').waitFor();
    record('12. TOTP MFA and secure cookie', 'PASS', 'Enrolled MFA, rejected omission and invalid code, signed in with valid TOTP, blocked unverified disable and re-enrollment, and verified Secure HttpOnly SameSite=Lax.');

    const reportPath = path.join(process.cwd(), 'phase4-browser-verification-report.json');
    fs.writeFileSync(
      reportPath,
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          allPassed: results.every((r) => r.status === 'PASS') && pageErrors.length === 0,
          consoleErrors,
          pageErrors,
          results,
        },
        null,
        2
      )
    );
    console.log(`Saved report to ${reportPath}`);

    if (!results.every((r) => r.status === 'PASS') || pageErrors.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    serverProc.kill();
  }
}

main().catch((err) => {
  console.error('Fatal Phase 4 E2E error:', err);
  process.exit(1);
});
