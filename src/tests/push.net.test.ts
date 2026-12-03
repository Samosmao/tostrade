import { describe, expect, it } from 'vitest';
import { isPushEndpoint, signalMessage } from '@/lib/push/pushLogic';

describe('push notifications', () => {
  it('accepts the real push services', () => {
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc123')).toBe(true);
    expect(isPushEndpoint('https://web.push.apple.com/QGk3abc')).toBe(true);
    expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
    expect(isPushEndpoint('https://wns2-sg2p.notify.windows.com/w/?token=abc')).toBe(true);
  });

  it('refuses anything else, so the server never posts to an arbitrary address', () => {
    for (const bad of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://127.0.0.1/fcm/send/abc',
      'https://localhost:3045/api/health',
      'https://fcm.googleapis.com.evil.example/send',
      'https://evil.example/?x=push.apple.com',
      'https://user:pass@web.push.apple.com/abc',
      'https://web.push.apple.com:8443/abc',
      'not a url',
    ]) expect(isPushEndpoint(bad)).toBe(false);
  });

  it('writes a signal the way a trader reads it', () => {
    const m = signalMessage({ id: 's1', code: 'XAUUSD', timeframe: 'M15', direction: 'BUY', entry: 4012.5, stopLoss: 4002, tp1: 4019.5, tp2: 4023 });
    expect(m.title).toBe('BUY XAUUSD · M15');
    expect(m.body).toBe('Entry 4,012.50 · SL 4,002.00 · TP1 4,019.50 · TP2 4,023.00');
    expect(m).toMatchObject({ url: '/app', tag: 'signal-s1' });
  });
});
