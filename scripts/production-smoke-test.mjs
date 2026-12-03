import { qaAdmin, qaServerEnvironment } from './qa-env.mjs';
import { spawn } from 'node:child_process';

const PORT = 3198;
const BASE_URL = `http://127.0.0.1:${PORT}`;

async function waitForServer(maxAttempts = 30) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return true;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function runSmokeTests() {
  console.log(`[SmokeTest] Starting production server on ${BASE_URL}...`);
  const serverProc = spawn(
    process.execPath,
    ['./node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(PORT)],
    {
      stdio: 'pipe',
      env: qaServerEnvironment(PORT),
      windowsHide: true,
    }
  );

  try {
    const ready = await waitForServer();
    if (!ready) {
      throw new Error('Production server failed to become healthy within 15s.');
    }
    console.log('[SmokeTest] 1. GET /api/health -> OK');
    const healthRes = await fetch(`${BASE_URL}/api/health`);
    const health = await healthRes.json();
    if (health.status !== 'ok' || health.safety?.autoTradingEnabled !== false) {
      throw new Error('Health check payload validation failed.');
    }

    console.log('[SmokeTest] 2. GET / (Dashboard HTML & Security Headers) -> OK');
    const rootRes = await fetch(`${BASE_URL}/`);
    if (!rootRes.ok) throw new Error(`GET / returned ${rootRes.status}`);
    const xFrame = rootRes.headers.get('x-frame-options');
    if (xFrame !== 'DENY') {
      throw new Error(`Expected X-Frame-Options: DENY, got ${xFrame}`);
    }

    console.log('[SmokeTest] 3. POST /api/ai/analyze (Unauthenticated Guard) -> 401');
    const unauthAiRes = await fetch(`${BASE_URL}/api/ai/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeframe: 'M15' }),
    });
    if (unauthAiRes.status !== 401) {
      throw new Error(`Expected 401 for unauthenticated AI call, got ${unauthAiRes.status}`);
    }

    console.log('[SmokeTest] 4. POST /api/auth/login (Owner Authentication) -> 200');
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: qaAdmin, password: process.env.GOLDVISION_QA_PASSWORD }),
    });
    if (!loginRes.ok) throw new Error(`Login failed with HTTP ${loginRes.status}`);
    const loginBody = await loginRes.json();
    const token = loginBody.token;
    if (!token) throw new Error('No session token returned on login.');

    console.log('[SmokeTest] 5. GET /api/market/candles?timeframe=M15 -> 200');
    const marketRes = await fetch(`${BASE_URL}/api/market/candles?timeframe=M15`);
    if (!marketRes.ok) throw new Error(`Market candles failed with HTTP ${marketRes.status}`);
    const marketData = await marketRes.json();
    if (marketData.symbol !== 'XAU/USD' || !Array.isArray(marketData.candles) || marketData.candles.length < 100) {
      throw new Error('Market candles response validation failed.');
    }

    console.log('[SmokeTest] 6. GET /api/market/insights (Multi-Timeframe Matrix) -> 200');
    const insightsRes = await fetch(`${BASE_URL}/api/market/insights`);
    if (!insightsRes.ok) throw new Error(`Market insights failed with HTTP ${insightsRes.status}`);
    const insights = await insightsRes.json();
    if (!Array.isArray(insights.matrix) || insights.matrix.length !== 6) {
      throw new Error('Multi-timeframe matrix validation failed.');
    }

    console.log('[SmokeTest] 7. POST /api/signals/evaluate (Deterministic Signal Engine) -> 200');
    const sigRes = await fetch(`${BASE_URL}/api/signals/evaluate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        timeframe: 'M15',
        strategyId: 'preset-ema-trend',
      }),
    });
    if (!sigRes.ok) throw new Error(`Signal evaluate failed with HTTP ${sigRes.status}`);
    const sigBody = await sigRes.json();
    if (!['BUY', 'SELL', 'NO_TRADE'].includes(sigBody.signal?.direction)) {
      throw new Error('Invalid signal direction returned.');
    }

    console.log('[SmokeTest] 8. POST /api/ai/analyze (Authenticated Bilingual AI Analysis) -> 200');
    const aiRes = await fetch(`${BASE_URL}/api/ai/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        timeframe: 'M15',
        strategyId: 'preset-ema-trend',
      }),
    });
    if (!aiRes.ok) throw new Error(`AI analyze failed with HTTP ${aiRes.status}`);
    const aiBody = await aiRes.json();
    if (!aiBody.analysis?.marketOverview?.en || !aiBody.analysis?.marketOverview?.km) {
      throw new Error('Bilingual EN/KM AI analysis validation failed.');
    }

    console.log('[SmokeTest] ALL 8 PRODUCTION RUNTIME SMOKE CHECKS PASSED!');
  } finally {
    serverProc.kill();
  }
}

runSmokeTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[SmokeTest] FAILED:', err);
    process.exit(1);
  });
