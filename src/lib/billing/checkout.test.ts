import { describe, expect, it } from 'vitest';

import {
  DOMINA_CHECKOUT_PLANS,
  DOMINA_MONTHLY_PRICE_CENTS,
  DOMINA_MONTHLY_PRICE_LABEL,
  PAGBANK_CHECKOUT_URL,
  getDominaCheckoutPlan,
  getRenewalWindow,
} from './checkout';

describe('DOMINA checkout configuration', () => {
  it('keeps the single monthly plan and PagBank link aligned', () => {
    expect(DOMINA_MONTHLY_PRICE_CENTS).toBe(7990);
    expect(DOMINA_MONTHLY_PRICE_LABEL).toBe('R$ 79,90');
    expect(PAGBANK_CHECKOUT_URL).toBe('https://pag.ae/829YCr74m');
  });

  it('routes each WhatsApp quantity to its matching PagBank checkout', () => {
    expect(
      DOMINA_CHECKOUT_PLANS.map((plan) => ({
        connections: plan.whatsappConnections,
        price: plan.monthlyPriceCents,
        url: plan.checkoutUrl,
      }))
    ).toEqual([
      { connections: 1, price: 7_990, url: 'https://pag.ae/829YCr74m' },
      { connections: 2, price: 9_980, url: 'https://pag.ae/829ZJzR2H' },
      { connections: 3, price: 11_970, url: 'https://pag.ae/829ZK9-2H' },
      { connections: 4, price: 13_960, url: 'https://pag.ae/829ZKTasH' },
    ]);
    expect(getDominaCheckoutPlan(3).monthlyPriceLabel).toBe('R$ 119,70');
  });

  it('classifies the 48-hour and 24-hour renewal windows', () => {
    const now = new Date('2026-09-15T12:00:00.000Z');

    expect(getRenewalWindow('2026-09-17T12:00:00.000Z', now)).toBe('48h');
    expect(getRenewalWindow('2026-09-16T12:00:00.000Z', now)).toBe('24h');
    expect(getRenewalWindow('2026-09-18T12:00:00.000Z', now)).toBeNull();
    expect(getRenewalWindow('2026-09-15T11:59:59.000Z', now)).toBeNull();
    expect(getRenewalWindow(null, now)).toBeNull();
  });
});
