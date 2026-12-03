import { describe, expect, it } from 'vitest';
import { detectDevice } from '@/components/pwa/InstallApp';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';

describe('install guide: which device and browser', () => {
  it('Safari on iPhone points at the bottom bar', () => {
    const d = detectDevice(`${IPHONE} Version/18.6 Mobile/15E148 Safari/604.1`, 'iPhone', 5, false);
    expect(d).toMatchObject({ kind: 'ios', inApp: false, shareAt: 'bottom', newSafari: false });
  });

  it('Safari 26 mentions the ··· button', () => {
    const d = detectDevice(`${IPHONE} Version/26.1 Mobile/15E148 Safari/604.1`, 'iPhone', 5, false);
    expect(d).toMatchObject({ kind: 'ios', shareAt: 'bottom', newSafari: true });
  });

  it('Chrome on iPhone points at the top', () => {
    const d = detectDevice(`${IPHONE} CriOS/142.0.0.0 Mobile/15E148 Safari/604.1`, 'iPhone', 5, false);
    expect(d).toMatchObject({ kind: 'ios', inApp: false, shareAt: 'top', newSafari: false });
  });

  it('iPad that reports itself as a Mac points at the top', () => {
    const d = detectDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15', 'MacIntel', 5, false);
    expect(d).toMatchObject({ kind: 'ios', shareAt: 'top' });
  });

  it('a real Mac is not treated as iOS', () => {
    const d = detectDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15', 'MacIntel', 0, false);
    expect(d).toMatchObject({ kind: 'other', inApp: false });
  });

  it('Facebook and plain web views on iPhone count as in-app', () => {
    expect(detectDevice(`${IPHONE} Mobile/15E148 [FBAN/FBIOS;FBAV/480.0]`, 'iPhone', 5, false).inApp).toBe(true);
    expect(detectDevice(`${IPHONE} Mobile/15E148`, 'iPhone', 5, false).inApp).toBe(true);
  });

  it('Facebook on Android counts as in-app, Chrome does not', () => {
    const chrome = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36';
    expect(detectDevice(chrome, 'Linux armv81', 5, false)).toMatchObject({ kind: 'other', android: true, inApp: false });
    expect(detectDevice(`${chrome} [FB_IAB/FB4A;FBAV/480.0;]`, 'Linux armv81', 5, false).inApp).toBe(true);
  });

  it('the installed app is recognised', () => {
    expect(detectDevice(`${IPHONE} Version/18.6 Mobile/15E148 Safari/604.1`, 'iPhone', 5, true).kind).toBe('standalone');
  });
});
