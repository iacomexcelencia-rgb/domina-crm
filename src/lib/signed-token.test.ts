import { beforeEach, describe, expect, it } from 'vitest';

import {
  createSignedToken,
  hashTokenSecret,
  verifySignedToken,
} from './signed-token';

describe('signed public tokens', () => {
  beforeEach(() => {
    process.env.PUBLIC_LINK_SIGNING_KEY =
      'test-signing-key-that-is-longer-than-thirty-two-characters';
  });

  it('round-trips the intended purpose and payload', () => {
    const token = createSignedToken(
      'booking_type',
      { bookingTypeId: 'booking-1' },
      60
    );
    expect(
      verifySignedToken<{ bookingTypeId: string }>(token, 'booking_type')
    ).toMatchObject({
      bookingTypeId: 'booking-1',
      purpose: 'booking_type',
    });
  });

  it('rejects tampering and use for another purpose', () => {
    const token = createSignedToken(
      'booking_type',
      { bookingTypeId: 'booking-1' },
      60
    );
    expect(() => verifySignedToken(token, 'booking_manage')).toThrow(
      'Invalid token purpose'
    );
    const [body, signature] = token.split('.');
    const tamperedSignature = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
    expect(() =>
      verifySignedToken(`${body}.${tamperedSignature}`, 'booking_type')
    ).toThrow('Invalid signed token');
  });

  it('hashes management nonces deterministically without storing the nonce', () => {
    expect(hashTokenSecret('secret')).toBe(hashTokenSecret('secret'));
    expect(hashTokenSecret('secret')).not.toContain('secret');
  });
});
