import type { SupabaseClient } from '@supabase/supabase-js';

import type { AdvancedFeatureKey } from './capabilities';

/**
 * Fail-closed feature check for service-role workers and webhook pipelines.
 * These callers bypass RLS, so they must enforce the same account rollout
 * before doing background work.
 */
export async function isAccountFeatureEnabled(
  db: SupabaseClient,
  accountId: string,
  feature: AdvancedFeatureKey
): Promise<boolean> {
  const { data, error } = await db.rpc('account_has_feature', {
    target_account_id: accountId,
    target_feature_key: feature,
  });

  if (error) {
    console.error('[product-access] feature check failed:', {
      accountId,
      feature,
      message: error.message,
    });
    return false;
  }

  return data === true;
}
