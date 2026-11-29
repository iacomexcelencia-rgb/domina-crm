import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountContext } from '@/lib/auth/account';

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: vi.fn() }));
vi.mock('@/lib/auth/account', () => ({
  ForbiddenError: class extends Error {},
  getCurrentAccount: vi.fn(),
  requireRole: vi.fn(),
}));
import { loadCallerAccountCapabilities } from './server';

type Result = {
  data: unknown;
  error: { code: string; message: string } | null;
};
const results: Record<string, Result> = {};
const filters = vi.fn();
const context = {
  accountId: 'customer',
  userId: 'user',
  supabase: {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: (key: string, value: unknown) => {
          filters(table, key, value);
          return chain;
        },
        maybeSingle: async () => results[table],
        then: (resolve: (value: Result) => unknown) => resolve(results[table]),
      };
      return chain;
    },
  },
} as unknown as AccountContext;
beforeEach(() => {
  filters.mockClear();
  for (const table of [
    'account_product_entitlements',
    'account_feature_rollouts',
  ]) {
    results[table] = {
      data: null,
      error: { code: 'PGRST205', message: `Missing public.${table}` },
    };
  }
  results.platform_admins = { data: null, error: null };
  results.managed_service_contracts = { data: null, error: null };
});

describe('server capability compatibility', () => {
  it('makes legacy features and scheduling available to the managed company team', async () => {
    results.managed_service_contracts.data = { account_id: 'customer' };
    const capabilities = await loadCallerAccountCapabilities(context);
    expect(capabilities.features.agents).toBe(true);
    expect(Object.keys(capabilities.features).filter(key => capabilities.features[key as keyof typeof capabilities.features])).toEqual(['agents']);
    expect(capabilities.features.commercial_proposals).toBe(false);
    expect(capabilities.limits.managed_scheduling).toBe(true);
  });
  it('keeps normal accounts Base when the legacy schema is absent', async () => {
    const result = await loadCallerAccountCapabilities(context);
    expect(result.product).toBe('base');
    expect(Object.values(result.features).every((enabled) => !enabled)).toBe(
      true
    );
    expect(filters).toHaveBeenCalledWith(
      'account_product_entitlements',
      'account_id',
      'customer'
    );
    expect(filters).toHaveBeenCalledWith(
      'account_feature_rollouts',
      'account_id',
      'customer'
    );
    expect(filters).toHaveBeenCalledWith('platform_admins', 'user_id', 'user');
    expect(filters).toHaveBeenCalledWith('platform_admins', 'is_active', true);
  });
  it('preserves only four legacy modules for a verified global admin', async () => {
    results.platform_admins.data = { user_id: 'user' };
    const result = await loadCallerAccountCapabilities(context);
    expect(
      Object.entries(result.features)
        .filter(([, enabled]) => enabled)
        .map(([key]) => key)
        .sort()
    ).toEqual(['agents', 'automations', 'broadcasts', 'flows']);
  });
  it('uses explicit entitlements when the schema exists, even for an admin', async () => {
    results.account_product_entitlements = { data: [], error: null };
    results.account_feature_rollouts = { data: [], error: null };
    results.platform_admins.data = { user_id: 'user' };
    expect((await loadCallerAccountCapabilities(context)).product).toBe('base');
    expect(
      filters.mock.calls.some(([table]) => table === 'platform_admins')
    ).toBe(false);
  });
  it('does not mask permission errors with a missing table in the other result', async () => {
    results.platform_admins.data = { user_id: 'user' };
    results.account_feature_rollouts.error = {
      code: '42501',
      message: 'permission denied',
    };
    await expect(loadCallerAccountCapabilities(context)).rejects.toThrow(
      'permission denied'
    );
  });
  it('does not grant compatibility if admin verification fails', async () => {
    results.platform_admins.error = {
      code: '42501',
      message: 'permission denied',
    };
    await expect(loadCallerAccountCapabilities(context)).rejects.toMatchObject({
      code: '42501',
    });
  });
});
