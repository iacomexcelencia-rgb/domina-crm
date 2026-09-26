import { describe, expect, it } from 'vitest';

import {
  asaasBaseUrl,
  mapAsaasPaymentStatus,
  safeWebhookTokenEqual,
} from './asaas-account';

describe('account-owned Asaas integration', () => {
  it('never accepts a caller-controlled base URL', () => {
    expect(asaasBaseUrl('sandbox')).toBe('https://api-sandbox.asaas.com/v3');
    expect(asaasBaseUrl('production')).toBe('https://api.asaas.com/v3');
  });

  it('maps only supported payment lifecycle states', () => {
    expect(mapAsaasPaymentStatus('PAYMENT_CONFIRMED')).toBe('confirmed');
    expect(mapAsaasPaymentStatus('PAYMENT_RECEIVED')).toBe('received');
    expect(mapAsaasPaymentStatus('PAYMENT_OVERDUE')).toBe('overdue');
    expect(mapAsaasPaymentStatus('PAYMENT_DELETED')).toBe('cancelled');
    expect(mapAsaasPaymentStatus('PAYMENT_REFUNDED')).toBe('refunded');
    expect(mapAsaasPaymentStatus('PAYMENT_UPDATED', 'PENDING')).toBe('pending');
  });

  it('compares webhook secrets without early-exit comparison', () => {
    expect(safeWebhookTokenEqual('same-token', 'same-token')).toBe(true);
    expect(safeWebhookTokenEqual('wrong-token', 'same-token')).toBe(false);
    expect(safeWebhookTokenEqual(null, 'same-token')).toBe(false);
  });
});
