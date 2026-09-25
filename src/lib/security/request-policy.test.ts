import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { getRequestPolicyFailure, MAX_API_BODY_BYTES } from './request-policy';

function request(
  url: string,
  init?: ConstructorParameters<typeof NextRequest>[1]
) {
  return new NextRequest(url, init);
}

describe('request policy', () => {
  it('allows same-origin browser mutations', () => {
    const result = getRequestPolicyFailure(
      request('https://crm.example.com/api/account', {
        method: 'POST',
        headers: { origin: 'https://crm.example.com' },
      })
    );
    expect(result).toBeNull();
  });

  it('rejects cross-origin browser mutations', () => {
    const result = getRequestPolicyFailure(
      request('https://crm.example.com/api/account', {
        method: 'POST',
        headers: { origin: 'https://attacker.example' },
      })
    );
    expect(result).toBe('origin_not_allowed');
  });

  it('rejects declared oversized API bodies', () => {
    const result = getRequestPolicyFailure(
      request('https://crm.example.com/api/radar/discovery', {
        method: 'POST',
        headers: {
          'content-length': String(MAX_API_BODY_BYTES + 1),
        },
      })
    );
    expect(result).toBe('body_too_large');
  });

  it('keeps the Baileys worker event contract outside this web limit', () => {
    const result = getRequestPolicyFailure(
      request('https://crm.example.com/api/whatsapp/mirror/events', {
        method: 'POST',
        headers: {
          'content-length': String(MAX_API_BODY_BYTES + 1),
        },
      })
    );
    expect(result).toBeNull();
  });

  it('allows server-to-server mutations without an Origin header', () => {
    const result = getRequestPolicyFailure(
      request('https://crm.example.com/api/billing/asaas/webhook', {
        method: 'POST',
      })
    );
    expect(result).toBeNull();
  });
});
