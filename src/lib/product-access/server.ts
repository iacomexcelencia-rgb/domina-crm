import type { SupabaseClient } from '@supabase/supabase-js';

import {
  ForbiddenError,
  getCurrentAccount,
  requireRole,
} from '@/lib/auth/account';
import type { AccountRole } from '@/lib/auth/roles';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  resolveAccountCapabilities,
  type AccountCapabilities,
  type AdvancedFeatureKey,
  type FeatureRolloutRow,
  type ProductEntitlementRow,
} from './capabilities';

export class FeatureUnavailableError extends ForbiddenError {
  readonly code = 'ACCOUNT_FEATURE_DISABLED' as const;
  constructor(readonly feature: AdvancedFeatureKey) {
    super('Este recurso não está ativo para esta empresa.');
    this.name = 'FeatureUnavailableError';
  }
}

export async function loadAccountCapabilities(
  accountId: string,
  client: SupabaseClient = supabaseAdmin()
): Promise<AccountCapabilities> {
  const [productsResult, featuresResult] = await Promise.all([
    client
      .from('account_product_entitlements')
      .select('product_code, is_active, limits')
      .eq('account_id', accountId),
    client
      .from('account_feature_rollouts')
      .select('feature_key, is_enabled, limits')
      .eq('account_id', accountId),
  ]);

  if (productsResult.error) {
    throw new Error(
      `Could not load account product entitlements: ${productsResult.error.message}`
    );
  }
  if (featuresResult.error) {
    throw new Error(
      `Could not load account feature rollouts: ${featuresResult.error.message}`
    );
  }

  return resolveAccountCapabilities({
    accountId,
    products: productsResult.data as ProductEntitlementRow[],
    features: featuresResult.data as FeatureRolloutRow[],
  });
}

export async function requireAccountFeature(
  feature: AdvancedFeatureKey,
  minRole: AccountRole = 'viewer'
) {
  const context =
    minRole === 'viewer'
      ? await getCurrentAccount()
      : await requireRole(minRole);
  const capabilities = await loadAccountCapabilities(
    context.accountId,
    context.supabase
  );

  if (!capabilities.features[feature]) {
    throw new FeatureUnavailableError(feature);
  }

  return { ...context, capabilities };
}

export async function accountHasFeature(
  accountId: string,
  feature: AdvancedFeatureKey
): Promise<boolean> {
  const capabilities = await loadAccountCapabilities(accountId);
  return capabilities.features[feature];
}
