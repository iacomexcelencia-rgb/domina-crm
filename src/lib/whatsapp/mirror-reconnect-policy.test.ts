import { describe, expect, it } from 'vitest';
import {
  mirrorDisconnectRequiresPairing,
  mirrorReconnectDelayMs,
  shouldClearMirrorSessionOnConnect,
} from './mirror-reconnect-policy';

describe('DOMINA Mirror reconnect policy', () => {
  it.each([408, 428, 503, 515, 440, undefined])(
    'preserves credentials after transient disconnect %s',
    (statusCode) => {
      expect(mirrorDisconnectRequiresPairing(statusCode)).toBe(false);
    }
  );

  it.each([401, 403, 411, 500])(
    'requires a new pairing after authentication failure %s',
    (statusCode) => {
      expect(mirrorDisconnectRequiresPairing(statusCode)).toBe(true);
    }
  );

  it('backs off retries and caps the delay at one minute before jitter', () => {
    expect(mirrorReconnectDelayMs(1, () => 0.5)).toBe(5_000);
    expect(mirrorReconnectDelayMs(2, () => 0.5)).toBe(10_000);
    expect(mirrorReconnectDelayMs(5, () => 0.5)).toBe(60_000);
    expect(mirrorReconnectDelayMs(20, () => 0.5)).toBe(60_000);
  });

  it('adds bounded jitter to avoid synchronized reconnect storms', () => {
    expect(mirrorReconnectDelayMs(1, () => 0)).toBe(4_000);
    expect(mirrorReconnectDelayMs(1, () => 1)).toBe(6_000);
  });

  it('only clears an existing session for an intentional replacement', () => {
    expect(shouldClearMirrorSessionOnConnect(false)).toBe(false);
    expect(shouldClearMirrorSessionOnConnect(true)).toBe(true);
  });
});
