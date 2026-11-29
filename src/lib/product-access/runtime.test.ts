import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isAccountFeatureEnabled } from './runtime';

function client(input: {
  rpcData?: boolean;
  rpcError?: { code: string; message: string } | null;
  owner?: string | null;
  admin?: boolean;
  managed?: boolean;
}) {
  const from = vi.fn((table: string) => {
    const result = table === 'managed_service_contracts' ? { data: input.managed ? { account_id: 'moving' } : null, error: null } : table === 'accounts'
      ? { data: input.owner ? { owner_user_id: input.owner } : null, error: null }
      : { data: input.admin ? { user_id: input.owner } : null, error: null };
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => result,
    };
    return chain;
  });
  return {
    db: {
      rpc: vi.fn(async () => ({ data: input.rpcData ?? null, error: input.rpcError ?? null })),
      from,
    } as unknown as SupabaseClient,
    from,
  };
}

const missingRpc = {
  code: 'PGRST202',
  message: 'Could not find the function public.account_has_feature(target_account_id, target_feature_key) in the schema cache',
};

describe('background account feature check', () => {
  it('runs only agents for a managed Mirror account, including a platform-admin owner', async () => {
    const { db } = client({ rpcError: missingRpc, managed: true, admin: true, owner: 'owner' });
    expect(await isAccountFeatureEnabled(db, 'moving', 'agents')).toBe(true);
    for (const key of ['broadcasts','automations','flows'] as const) expect(await isAccountFeatureEnabled(db, 'moving', key)).toBe(false);
  });
  it('uses the database RPC when it is present', async () => {
    const { db, from } = client({ rpcData: true });
    expect(await isAccountFeatureEnabled(db, 'account-1', 'agents')).toBe(true);
    expect(from).not.toHaveBeenCalled();
  });

  it('permits legacy agents only for an active platform-admin-owned account', async () => {
    const { db } = client({ rpcError: missingRpc, owner: 'admin-1', admin: true });
    expect(await isAccountFeatureEnabled(db, 'account-1', 'agents')).toBe(true);
  });

  it('does not permit another customer or a newer feature through the fallback', async () => {
    const regular = client({ rpcError: missingRpc, owner: 'user-1', admin: false });
    expect(await isAccountFeatureEnabled(regular.db, 'account-1', 'agents')).toBe(false);
    const newer = client({ rpcError: missingRpc, owner: 'admin-1', admin: true });
    expect(await isAccountFeatureEnabled(newer.db, 'account-1', 'crm_ai')).toBe(false);
    expect(newer.from).not.toHaveBeenCalled();
  });

  it('fails closed for unrelated errors', async () => {
    const { db, from } = client({ rpcError: { code: 'PGRST301', message: 'Connection failed' } });
    expect(await isAccountFeatureEnabled(db, 'account-1', 'agents')).toBe(false);
    expect(from).not.toHaveBeenCalled();
  });
});
