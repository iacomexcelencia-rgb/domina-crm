import { describe, expect, it } from 'vitest';
import {
  buildAuthCallbackUrl,
  getSafeAuthDestination,
} from '@/lib/auth/redirects';

describe('getSafeAuthDestination', () => {
  it('allows the known authentication destinations', () => {
    expect(getSafeAuthDestination('/dashboard')).toBe('/dashboard');
    expect(getSafeAuthDestination('/reset-password')).toBe('/reset-password');
    expect(getSafeAuthDestination('/auth/confirmed')).toBe('/auth/confirmed');
  });

  it('allows invitation routes without query strings', () => {
    expect(getSafeAuthDestination('/join/invite-token-123')).toBe(
      '/join/invite-token-123'
    );
  });

  it('rejects external and malformed destinations', () => {
    expect(getSafeAuthDestination('https://example.com')).toBe(
      '/auth/confirmed'
    );
    expect(getSafeAuthDestination('//example.com')).toBe('/auth/confirmed');
    expect(getSafeAuthDestination('/join/token?next=//example.com')).toBe(
      '/auth/confirmed'
    );
    expect(getSafeAuthDestination('/join/token\\evil')).toBe('/auth/confirmed');
  });
});

describe('buildAuthCallbackUrl', () => {
  it('builds a same-origin callback with an encoded destination', () => {
    expect(
      buildAuthCallbackUrl(
        'https://dominacrm.vercel.app',
        '/join/invite-token-123'
      )
    ).toBe(
      'https://dominacrm.vercel.app/auth/callback?next=%2Fjoin%2Finvite-token-123'
    );
  });
});
