import { describe, expect, it } from 'vitest';

import { buildSaasDashboard } from './saas-dashboard';

describe('buildSaasDashboard', () => {
  it('separates contracted MRR from confirmed revenue', () => {
    const dashboard = buildSaasDashboard({
      period: '30d',
      now: new Date('2026-09-16T12:00:00.000Z'),
      accounts: [
        {
          id: 'active',
          name: 'Conta ativa',
          created_at: '2026-09-10T12:00:00.000Z',
          billing_status: 'active',
          max_whatsapp_connections: 2,
        },
        {
          id: 'lifetime',
          name: 'Conta vitalícia',
          created_at: '2026-01-01T12:00:00.000Z',
          billing_status: 'lifetime',
        },
        {
          id: 'moving',
          name: 'Moving',
          created_at: '2026-09-09T12:00:00.000Z',
          billing_status: 'active',
          max_whatsapp_connections: 4,
          managed_monthly_fee_cents: 150_000,
        },
        {
          id: 'paused',
          name: 'Contrato encerrado',
          created_at: '2026-09-01T12:00:00.000Z',
          billing_status: 'active',
          subscription_ends_at: '2026-09-10T00:00:00.000Z',
          managed_monthly_fee_cents: 150_000,
        },
      ],
      billingOrders: [
        {
          account_id: 'active',
          kind: 'subscription',
          product_code: 'complete',
          amount_cents: 9_980,
          status: 'paid',
          paid_at: '2026-09-12T12:00:00.000Z',
          created_at: '2026-09-12T12:00:00.000Z',
        },
      ],
      billingEvents: [],
      contacts: [],
      deals: [],
      conversations: [],
      presence: [],
      whatsapp: [],
    });

    expect(dashboard.metrics.mrrCents).toBe(159_980);
    expect(dashboard.metrics.managedMrrCents).toBe(150_000);
    expect(dashboard.metrics.managedActiveAccounts).toBe(1);
    expect(dashboard.metrics.revenueCents).toBe(9_980);
    expect(dashboard.metrics.activeSubscribers).toBe(2);
    expect(dashboard.metrics.lifetimeAccounts).toBe(1);
  });

  it('does not count pending orders as received revenue', () => {
    const dashboard = buildSaasDashboard({
      period: '30d',
      now: new Date('2026-09-16T12:00:00.000Z'),
      accounts: [],
      billingOrders: [
        {
          account_id: 'pending',
          kind: 'subscription',
          product_code: 'complete',
          amount_cents: 7_990,
          status: 'awaiting_payment',
          paid_at: null,
          created_at: '2026-09-12T12:00:00.000Z',
        },
      ],
      billingEvents: [],
      contacts: [],
      deals: [],
      conversations: [],
      presence: [],
      whatsapp: [],
    });

    expect(dashboard.metrics.revenueCents).toBe(0);
    expect(dashboard.metrics.pendingRevenueCents).toBe(7_990);
  });
});
