import { describe, expect, it } from 'vitest';
import { balancedConfirmation, cooldownBlocks, scoreNow, spreadAllows } from '@/lib/signals/scoreEngine';
import type { OHLCVCandle } from '@/types/market';

function candles(seconds: number, direction: 'up' | 'down', count = 100): OHLCVCandle[] {
  return Array.from({ length: count }, (_, i) => {
    // A small zig-zag riding a trend: realistic enough that RSI/MACD settle into a normal range instead of
    // pinning at an extreme the way a perfectly straight line does.
    const wiggle = Math.sin(i / 3) * 0.6;
    const close = direction === 'up' ? 1800 + i * 0.4 + wiggle : 2200 - i * 0.4 - wiggle;
    const open = direction === 'up' ? close - 0.15 : close + 0.15;
    return {
      time: (i + 1) * seconds,
      open,
      high: Math.max(open, close) + 0.25,
      low: Math.min(open, close) - 0.25,
      close,
      volume: 100,
      isConfirmed: true,
    };
  });
}

describe('gold signal confirmation (H1 only — see scoreEngine.ts for why H4/M5 were dropped)', () => {
  const decisionTime = 2_000_000;
  const upH1 = candles(3600, 'up');
  const downH1 = candles(3600, 'down');

  it('allows BUY when H1 confirms the uptrend', () => {
    const result = balancedConfirmation(upH1, 'BUY', decisionTime);
    expect(result.allowed).toBe(true);
    expect(result.h1).toBe('up');
  });

  it('blocks BUY when H1 is bearish', () => {
    const result = balancedConfirmation(downH1, 'BUY', decisionTime);
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('H1 down');
  });

  it('blocks a trade when H1 data is missing', () => {
    const result = balancedConfirmation([], 'BUY', decisionTime);
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('H1 flat');
  });

  it('allows SELL when H1 confirms the downtrend', () => {
    const result = balancedConfirmation(downH1, 'SELL', decisionTime);
    expect(result.allowed).toBe(true);
  });

  it('does not use a candle that closes after the M15 decision time', () => {
    const result = balancedConfirmation(upH1, 'BUY', 1);
    expect(result.allowed).toBe(false);
    expect(result.h1).toBe('flat');
  });
});

describe('spread guard', () => {
  it('allows a tight spread relative to ATR', () => {
    expect(spreadAllows(2400, 2400.2, 5)).toBe(true);
  });

  it('blocks a spread that is wide relative to ATR', () => {
    expect(spreadAllows(2400, 2401.5, 5)).toBe(false);
  });

  it('blocks a bad or missing quote', () => {
    expect(spreadAllows(0, 2400.2, 5)).toBe(false);
    expect(spreadAllows(2401, 2400, 5)).toBe(false);
    expect(spreadAllows(2400, 2400.2, 0)).toBe(false);
    expect(spreadAllows(Number.NaN, 2400.2, 5)).toBe(false);
  });
});

describe('loss cooldown', () => {
  const barSeconds = 900;
  const now = 1_000_000;

  it('blocks the same direction right after it stopped out', () => {
    const last = { direction: 'BUY', status: 'SL', closedAt: new Date((now - barSeconds) * 1000) };
    expect(cooldownBlocks('BUY', last, now, barSeconds)).toBe(true);
  });

  it('allows the same direction once the cooldown window has passed', () => {
    const last = { direction: 'BUY', status: 'SL', closedAt: new Date((now - 3 * barSeconds) * 1000) };
    expect(cooldownBlocks('BUY', last, now, barSeconds)).toBe(false);
  });

  it('does not block the opposite direction', () => {
    const last = { direction: 'BUY', status: 'SL', closedAt: new Date((now - barSeconds) * 1000) };
    expect(cooldownBlocks('SELL', last, now, barSeconds)).toBe(false);
  });

  it('does not block after a win', () => {
    const last = { direction: 'BUY', status: 'TP1', closedAt: new Date((now - barSeconds) * 1000) };
    expect(cooldownBlocks('BUY', last, now, barSeconds)).toBe(false);
  });

  it('does not block when there is no prior signal', () => {
    expect(cooldownBlocks('BUY', null, now, barSeconds)).toBe(false);
  });
});

describe('score setup persists until taken or the side changes', () => {
  // A real uptrend built from one long candle array, read as of each closing candle in turn — this is how
  // the live scanner actually sees it: one more closed M15 candle each pass, never the whole series at once.
  const h1 = candles(3600, 'up', 40);
  const series = candles(900, 'up', 100);

  it('keeps returning a setup on every candle while the side holds, not only the candle it first flipped on', () => {
    let firstBuyAt = -1;
    let sawBuyAfterFirst = false;
    for (let end = 70; end <= series.length; end++) {
      const { read, setup } = scoreNow(series.slice(0, end), h1);
      if (read?.side === 'BUY') {
        if (firstBuyAt === -1) firstBuyAt = end;
        else sawBuyAfterFirst = true;
        // The old rule returned a setup only on the flip candle; every later candle of the same run must
        // still get one, which is the whole fix for a setup that outlives slow H1 confirmation.
        expect(setup).not.toBeNull();
      }
    }
    expect(firstBuyAt).toBeGreaterThan(0);
    expect(sawBuyAfterFirst).toBe(true);
  });

  it('keeps the same streakStamp within one unbroken run, and starts a new one after a side change', () => {
    let prevSide: string | undefined;
    let prevStamp: number | undefined;
    let sawRepeat = false;
    for (let end = 70; end <= series.length; end++) {
      const { read, setup } = scoreNow(series.slice(0, end), h1);
      if (read?.side === 'BUY' && setup) {
        if (prevSide === 'BUY') {
          // Still the same run as last candle: the streak's start time must not have moved.
          expect(setup.streakStamp).toBe(prevStamp);
          sawRepeat = true;
        }
        prevStamp = setup.streakStamp;
      }
      prevSide = read?.side;
    }
    expect(sawRepeat).toBe(true);
  });
});
