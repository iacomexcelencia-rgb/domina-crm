import { describe, expect, it } from 'vitest';

import {
  createBaseCapabilities,
  createLegacyPlatformAdminCapabilities,
  isLegacyPlatformAdminFeature,
  isMissingCapabilitiesRpcError,
  isMissingCapabilitiesSchemaError,
  resolveAccountCapabilities,
} from './capabilities';

describe('account capabilities', () => {
  it('fails closed for every advanced feature', () => {
    const capabilities = createBaseCapabilities('account-1');

    expect(capabilities.product).toBe('base');
    expect(Object.values(capabilities.features).every((value) => !value)).toBe(
      true
    );
  });

  it('restores only pre-migration modules for a verified platform admin', () => {
    const capabilities = createLegacyPlatformAdminCapabilities('account-1');

    expect(capabilities.product).toBe('advanced');
    expect(
      Object.entries(capabilities.features)
        .filter(([, enabled]) => enabled)
        .map(([feature]) => feature)
        .sort()
    ).toEqual(['agents', 'automations', 'broadcasts', 'flows']);
    expect(isLegacyPlatformAdminFeature('agents')).toBe(true);
    expect(isLegacyPlatformAdminFeature('crm_ai')).toBe(false);
  });

  it('recognizes only missing capability tables, not unrelated failures', () => {
    expect(
      isMissingCapabilitiesSchemaError({
        code: 'PGRST205',
        message:
          "Could not find the table 'public.account_product_entitlements' in the schema cache",
      })
    ).toBe(true);
    expect(
      isMissingCapabilitiesSchemaError({
        code: 'PGRST205',
        message: "Could not find the table 'public.accounts' in the schema cache",
      })
    ).toBe(false);
    expect(
      isMissingCapabilitiesSchemaError({
        code: 'PGRST301',
        message: 'Connection failed',
      })
    ).toBe(false);
  });

  it('recognizes only the missing capability RPC', () => {
    expect(
      isMissingCapabilitiesRpcError({
        code: 'PGRST202',
        message:
          'Could not find the function public.account_has_feature(target_account_id, target_feature_key) in the schema cache',
      })
    ).toBe(true);
    expect(
      isMissingCapabilitiesRpcError({
        code: 'PGRST202',
        message: 'Could not find the function public.other_feature() in the schema cache',
      })
    ).toBe(false);
  });

  it('requires both the advanced product and the individual rollout', () => {
    const base = resolveAccountCapabilities({
      accountId: 'account-1',
      products: [{ product_code: 'advanced', is_active: false }],
      features: [{ feature_key: 'flows', is_enabled: true }],
    });
    const advanced = resolveAccountCapabilities({
      accountId: 'account-1',
      products: [{ product_code: 'advanced', is_active: true }],
      features: [{ feature_key: 'flows', is_enabled: true }],
    });

    expect(base.features.flows).toBe(false);
    expect(advanced.features.flows).toBe(true);
    expect(advanced.features.agents).toBe(false);
  });

  it('merges only scalar limits and ignores unknown features', () => {
    const capabilities = resolveAccountCapabilities({
      accountId: 'account-1',
      products: [
        {
          product_code: 'advanced',
          is_active: true,
          limits: { ai_monthly_credits: 1000, unsafe: { nested: true } },
        },
      ],
      features: [
        {
          feature_key: 'crm_ai',
          is_enabled: true,
          limits: { daily_requests: 20 },
        },
        { feature_key: 'future_feature', is_enabled: true },
      ],
    });

    expect(capabilities.limits).toEqual({
      ai_monthly_credits: 1000,
      daily_requests: 20,
    });
    expect(capabilities.features.crm_ai).toBe(true);
  });
});
