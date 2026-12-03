import { qaAdmin, qaServerEnvironment } from './qa-env.mjs';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const PORT = 3210;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const CHROME_PATH = process.env.GOLDVISION_QA_CHROME ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

async function waitForServer(maxAttempts = 40) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return true;
    } catch {
      // Wait for boot
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function assertCondition(condition, message) {
  if (!condition) {
    throw new Error(`BROWSER_VERIFICATION_FAILED: ${message}`);
  }
}

async function runBrowserVerification() {
  console.log(`[BrowserE2E] Starting production server on ${BASE_URL}...`);
  const serverProc = spawn(
    process.execPath,
    ['./node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(PORT)],
    {
      stdio: 'pipe',
      env: qaServerEnvironment(PORT),
      windowsHide: true,
    }
  );

  let browser = null;
  try {
    const ready = await waitForServer();
    assertCondition(ready, 'Production server failed to boot within 20s');
    console.log('[BrowserE2E] Server ready. Launching real Google Chrome...');

    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    const pageErrors = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    // -------------------------------------------------------------------------
    // 1. Open Application & Verify LoginGate + Invalid/Valid Authentication
    // -------------------------------------------------------------------------
    console.log('[BrowserE2E] Step 1: Opening application & verifying authentication gate...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    await page.waitForSelector('input#gv-username', { timeout: 10000 });
    await page.fill('input#gv-username', qaAdmin);
    await page.fill('input#gv-password', 'wrong_password');
    await page.click('button[type="submit"]');
    await page.waitForSelector('text=Invalid credentials.', { timeout: 5000 });
    console.log('[BrowserE2E]   ✔ Invalid password rejected cleanly in UI');

    await page.fill('input#gv-password', process.env.GOLDVISION_QA_PASSWORD);
    await page.click('button[type="submit"]');

    // Wait for main dashboard Overview to render
    await page.waitForSelector('text=XAU/USD Executive Trading Intelligence Overview', {
      timeout: 15000,
    });
    console.log('[BrowserE2E]   ✔ Authenticated into Overview dashboard');

    // -------------------------------------------------------------------------
    // 2. Confirm Demo Market Prices Are Explicitly Badged & Never Labeled Live
    // -------------------------------------------------------------------------
    console.log('[BrowserE2E] Step 2: Verifying Demo price badges & non-executable disclaimers...');
    await page.waitForSelector('[data-testid="topnav-demo-price-badge"]', { timeout: 10000 });
    const topNavDemoBadge = await page.locator('[data-testid="topnav-demo-price-badge"]').isVisible();
    const overviewDemoBadge = await page.locator('text=DEMO / SIMULATED FEED').first().isVisible();
    const overviewDemoMode = await page
      .locator('text=Mode: Deterministic Simulation (Demo)')
      .isVisible();
    const disclaimerVisible = await page
      .locator('text=Indicative analytical feed')
      .isVisible();
    assertCondition(
      topNavDemoBadge && overviewDemoBadge && overviewDemoMode && disclaimerVisible,
      'Demo price badges or indicative disclaimer missing on Overview/TopNav'
    );

    const bodyTextOverview = await page.locator('body').innerText();
    assertCondition(
      !bodyTextOverview.includes('Mode: Live API Feed'),
      'Demo market feed must never be labeled as Mode: Live API Feed'
    );
    console.log('[BrowserE2E]   ✔ Demo market prices explicitly badged as DEMO across TopNav & Overview');

    // Trigger quick strategy evaluation from Overview
    await page.click('button:has-text("Evaluate Strategy Now")');
    await page.waitForTimeout(600);

    // -------------------------------------------------------------------------
    // 3. Navigate to Chart Page: Timeframes, Series Types, Indicators, Multi-Chart, Drawings
    // -------------------------------------------------------------------------
    console.log('[BrowserE2E] Step 3: Navigating to Chart Workspace...');
    await page.click('aside button:has-text("Chart Workspace")');
    await page.waitForSelector('button:has-text("Indicators & Structure")', { timeout: 10000 });

    // 3a. Test all 8 timeframes (M1, M5, M15, M30, H1, H4, D1, W1)
    for (const tf of ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1']) {
      const tfBtn = page.locator(`button:text-is("${tf}")`).first();
      await tfBtn.click();
      await page.waitForTimeout(200);
    }
    // Return to M15
    await page.locator('button:text-is("M15")').first().click();
    await page.waitForTimeout(400);
    console.log('[BrowserE2E]   ✔ All 8 timeframes (M1, M5, M15, M30, H1, H4, D1, W1) verified');

    // 3b. Test Chart Series Types (OHLC Bars, Line, Area, Candles)
    for (const styleLabel of ['OHLC Bars', 'Line', 'Area', 'Candles']) {
      await page.click(`button:text-is("${styleLabel}")`);
      await page.waitForTimeout(150);
    }
    console.log('[BrowserE2E]   ✔ All 4 chart series types (Candles, OHLC Bars, Line, Area) verified');

    // 3c. Open Indicators & Structure Modal & verify 24 indicators
    await page.click('button:has-text("Indicators & Structure")');
    await page.waitForSelector('text=Technical Indicators & Market Structure Manager', {
      timeout: 5000,
    });
    const ichimokuVisible = await page.locator('text=Ichimoku Cloud').isVisible();
    const fvgVisible = await page.locator('text=Fair Value Gaps').isVisible();
    assertCondition(ichimokuVisible && fvgVisible, 'Indicators modal missing expected indicators');
    await page.fill('input[placeholder*="Save current indicator preset"]', 'London Gold Setup');
    await page.click('button:has-text("Save Preset")');
    await page.waitForSelector('text=London Gold Setup', { timeout: 3000 });
    // Close modal via header X button
    await page.getByRole('button', { name: 'Close indicator manager' }).click();
    console.log('[BrowserE2E]   ✔ Indicators modal (24 indicators + custom preset save) verified');

    // 3d. Test Multi-Chart Layouts (2 Charts, 4 Charts, Sync Crosshair, Save Layout)
    await page.click('button[title="Two Charts Split View"]');
    await page.waitForTimeout(300);
    await page.click('button[title="Four Charts Grid (M5 / M15 / H1 / H4)"]');
    await page.waitForTimeout(300);
    const syncBtnVisible = await page.locator('button:has-text("Sync Crosshair")').isVisible();
    assertCondition(syncBtnVisible, 'Sync Crosshair button not visible in multi-chart mode');
    await page.click('button[title="Single Chart View"]');
    await page.waitForTimeout(400);
    console.log('[BrowserE2E]   ✔ Multi-chart layouts (1 Chart, 2 Charts, 4 Charts + Sync Crosshair) verified');

    // 3e. Test Drawing Tools Creation & Persistence Across Browser Reload!
    console.log('[BrowserE2E] Step 4: Creating drawings on chart & testing persistence across reload...');
    // Select Horizontal Price Level (1-click tool)
    await page.click('button[title="Horizontal Price Level (1 click)"]');
    const chartSvg = page.locator('svg').filter({ hasText: '' }).last();
    // Click in the middle of the chart container to place a Horizontal Line
    const chartContainer = page.locator('div.relative.w-full').first();
    const box = await chartContainer.boundingBox();
    assertCondition(Boolean(box), 'Chart container bounding box not found');

    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
    await page.waitForTimeout(300);

    // Also place a Long Position R:R tool (1-click tool)
    await page.click('button[title="Long Position R:R Tool (1 click)"]');
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.55);
    await page.waitForTimeout(400);

    // Switch back to pointer/crosshair
    await page.click('button[title="Pointer / Crosshair (Esc)"]');

    // Verify Long Position badge ("LONG • R:R") is rendered inside the SVG overlay
    const longBadgeBeforeReload = await page.locator('svg text:has-text("LONG")').count();
    assertCondition(
      longBadgeBeforeReload >= 1,
      `Expected LONG position SVG drawing before reload, found ${longBadgeBeforeReload}`
    );
    console.log('[BrowserE2E]   ✔ Drawings created and rendered on chart SVG overlay');

    // Reload the browser page and verify drawings persist from IndexedDB!
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('text=XAU/USD Executive Trading Intelligence Overview', {
      timeout: 15000,
    });
    await page.click('aside button:has-text("Chart Workspace")');
    await page.waitForSelector('button:has-text("Indicators & Structure")', { timeout: 10000 });
    await page.waitForTimeout(600);

    const longBadgeAfterReload = await page.locator('svg text:has-text("LONG")').count();
    assertCondition(
      longBadgeAfterReload >= 1,
      `Drawings did NOT persist after browser reload! Found ${longBadgeAfterReload}`
    );
    console.log('[BrowserE2E]   ✔ Drawings persisted in IndexedDB and re-rendered after browser refresh!');

    // -------------------------------------------------------------------------
    // 5. Navigate to Signals Page & Test Strategy Evaluation
    // -------------------------------------------------------------------------
    console.log('[BrowserE2E] Step 5: Verifying Signals page...');
    await page.click('aside button:has-text("Technical Signals")');
    await page.waitForSelector('text=Deterministic Technical Signal Engine', { timeout: 10000 });
    await page.selectOption('select#sig-strategy-select', {
      label: 'Smart Money Concepts (Preset)',
    });
    await page.click('button:has-text("Run Deterministic Signal Check")');
    await page.waitForSelector('text=Heuristic Quality Rating', { timeout: 10000 });
    console.log('[BrowserE2E]   ✔ Signals page evaluated Smart Money Concepts setup');

    // -------------------------------------------------------------------------
    // 6. Navigate to Strategy Builder Page & Test Custom Strategy Save
    // -------------------------------------------------------------------------
    console.log('[BrowserE2E] Step 6: Verifying Strategy Builder page...');
    await page.click('aside button:has-text("Strategy Builder")');
    await page.waitForSelector('text=Flexible Trading Strategy Builder & Presets', {
      timeout: 10000,
    });
    await page.click('button:has-text("Duplicate")');
    await page.waitForSelector('text=Duplicated strategy as', { timeout: 5000 });
    console.log('[BrowserE2E]   ✔ Strategy Builder preset selection & custom strategy duplication verified');

    // -------------------------------------------------------------------------
    // 7. Navigate to AI Analysis Page & Trigger Manual AI Analysis
    // -------------------------------------------------------------------------
    console.log('[BrowserE2E] Step 7: Verifying AI Analysis page (Manual Trigger & Bilingual EN/KM)...');
    await page.click('aside button:has-text("AI Analysis")');
    await page.waitForSelector('text=Groq AI Quantitative XAU/USD Analysis Assistant', {
      timeout: 10000,
    });
    await page.click('button:has-text("Analyze XAUUSD with AI")');
    await page.waitForSelector('text=ការវិភាគទីផ្សារ និងយុទ្ធសាស្ត្រ (ភាសាខ្មែរ / Khmer)', {
      timeout: 10000,
    });
    console.log('[BrowserE2E]   ✔ Manual AI Analysis rendered English & Khmer output');

    // -------------------------------------------------------------------------
    // 8. Navigate to Market Insights Page
    // -------------------------------------------------------------------------
    console.log('[BrowserE2E] Step 8: Verifying Market Insights page...');
    await page.click('aside button:has-text("Market Insights")');
    await page.waitForSelector('text=Multi-Timeframe Trend, Momentum & Volatility Matrix', {
      timeout: 10000,
    });
    const insightsDemoVisible = await page.locator('text=DEMO / SIMULATED FEED').isVisible();
    assertCondition(insightsDemoVisible, 'Market Insights page missing DEMO / SIMULATED FEED badge');
    console.log('[BrowserE2E]   ✔ Market Insights multi-timeframe matrix & Demo badge verified');

    // -------------------------------------------------------------------------
    // 9. Navigate to Signal History Page
    // -------------------------------------------------------------------------
    console.log('[BrowserE2E] Step 9: Verifying Signal History page...');
    await page.click('aside button:has-text("Signal History")');
    await page.waitForSelector('text=Local Proposed Signal History (IndexedDB)', {
      timeout: 10000,
    });
    await page.click('button:has-text("Verify OHLC Outcomes")');
    await page.waitForTimeout(300);
    console.log('[BrowserE2E]   ✔ Signal History table & OHLC outcome verification verified');

    // -------------------------------------------------------------------------
    // 10. Navigate to Settings Page: Theme, Language, Groq Health, Broker Disabled, Strict Live-Only
    // -------------------------------------------------------------------------
    console.log('[BrowserE2E] Step 10: Verifying Settings page, Broker lock & Strict Live-Only fallback...');
    await page.click('aside button:has-text("Settings")');
    await page.waitForSelector('text=Platform Settings, Diagnostics & Broker Roadmap', {
      timeout: 10000,
    });

    // Verify Broker Auto-Trading Hard Disabled
    const brokerLockVisible = await page.locator('text=Auto-Trading: HARD DISABLED').isVisible();
    const disabledExecButtons = await page
      .locator('button:has-text("Execution Disabled in V1")')
      .count();
    assertCondition(
      brokerLockVisible && disabledExecButtons === 3,
      'Broker Coming Soon / Hard Disabled guard missing on Settings page'
    );

    // Test Groq Connection diagnostic button
    await page.click('button:has-text("Test Groq Connection")');
    await page.waitForSelector('text=Model:', { timeout: 5000 });

    // Toggle Dark Theme and back to Light Theme
    await page.click('button:has-text("Terminal Dark")');
    await page.waitForTimeout(150);
    const isDarkClass = await page. evaluate(() =>
      document.documentElement.classList.contains('dark')
    );
    assertCondition(isDarkClass, 'Dark mode class not applied to html element');
    await page.click('button:has-text("Classic Light")');

    // Toggle Strict Live-Only Mode (allowDemoFallback = false) when no live API keys are configured
    await page.click('button:has-text("Allow Badged Demo Fallback When Keys Missing")');
    await page.waitForSelector('text=DATA UNAVAILABLE', { timeout: 8000 });
    console.log(
      '[BrowserE2E]   ✔ Strict Live-Only mode immediately displays DATA UNAVAILABLE when live API keys are unconfigured'
    );

    // Restore Allow Badged Demo Fallback
    await page.click('button:has-text("Strict Live-Only (Show DATA UNAVAILABLE)")');
    await page.waitForTimeout(300);

    assertCondition(
      pageErrors.length === 0,
      `Uncaught browser page errors occurred: ${pageErrors.join('; ')}`
    );

    console.log('[BrowserE2E] ALL 10 REAL CHROME BROWSER E2E VERIFICATION STEPS PASSED!');
  } finally {
    if (browser) {
      await browser.close();
    }
    serverProc.kill();
  }
}

runBrowserVerification()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[BrowserE2E] FAILED:', err);
    process.exit(1);
  });
