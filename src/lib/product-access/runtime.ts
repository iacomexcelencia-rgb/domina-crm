import type { SupabaseClient } from '@supabase/supabase-js';

import {
  isLegacyPlatformAdminFeature,
  isMissingCapabilitiesRpcError,
  type AdvancedFeatureKey,
} from './capabilities';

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
    // Older installations predate account capabilities. Match the existing
    // request-side compatibility only for an account owned by a verified
    // platform admin; never unlock a regular customer's background jobs.
    if (isMissingCapabilitiesRpcError(error) && isLegacyPlatformAdminFeature(feature)) {
      const { data: managed, error: contractError } = await db.from('managed_service_contracts')
        .select('account_id').eq('account_id', accountId).maybeSingle();
      if (contractError && !['42P01', 'PGRST205'].includes(contractError.code)) return false;
      if (managed) return feature === 'agents';
      const { data: account, error: accountError } = await db.from('accounts')
        .select('owner_user_id').eq('id', accountId).maybeSingle();
      if (!accountError && account?.owner_user_id) {
        const { data: admin, error: adminError } = await db.from('platform_admins')
          .select('user_id').eq('user_id', account.owner_user_id)
          .eq('is_active', true).maybeSingle();
        if (!adminError && admin) return true;
      }
    }
    console.error('[product-access] feature check failed:', {
      accountId,
      feature,
      message: error.message,
    });
    return false;
  }

  return data === true;
}
