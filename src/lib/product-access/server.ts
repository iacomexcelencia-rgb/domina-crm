import type { SupabaseClient } from '@supabase/supabase-js';

import {
  ForbiddenError,
  getCurrentAccount,
  requireRole,
  type AccountContext,
} from '@/lib/auth/account';
import type { AccountRole } from '@/lib/auth/roles';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  createLegacyPlatformAdminCapabilities,
  createManagedMirrorCapabilities,
  isMissingCapabilitiesSchemaError,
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

class CapabilitiesSchemaUnavailableError extends Error {
  constructor() {
    super('Account capabilities schema is unavailable.');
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

  // A missing legacy table must not mask a permission/network error in the
  // other query. Compatibility is allowed only for recognized missing schema.
  const errors = [productsResult.error, featuresResult.error].filter(Boolean);
  const unexpectedError = errors.find(
    (error) => !isMissingCapabilitiesSchemaError(error)
  );
  if (unexpectedError)
    throw new Error(
      `Could not load account capabilities: ${unexpectedError.message}`
    );
  if (errors.length) throw new CapabilitiesSchemaUnavailableError();

  return resolveAccountCapabilities({
    accountId,
    products: productsResult.data as ProductEntitlementRow[],
    features: featuresResult.data as FeatureRolloutRow[],
  });
}

export async function loadCallerAccountCapabilities(
  context: AccountContext
): Promise<AccountCapabilities> {
  try {
    return await loadAccountCapabilities(context.accountId, context.supabase);
  } catch (error) {
    if (!(error instanceof CapabilitiesSchemaUnavailableError)) {
      throw error;
    }

    // Only a verified platform admin may retain access to pre-migration
    // modules. Normal accounts and newer Advanced features remain disabled.
    const { data, error: adminError } = await context.supabase
      .from('platform_admins')
      .select('user_id')
      .eq('user_id', context.userId)
      .eq('is_active', true)
      .maybeSingle();
    if (adminError) throw adminError;
    if (!data) {
      const { data: managed, error } = await context.supabase.from('managed_service_contracts')
        .select('account_id').eq('account_id', context.accountId).maybeSingle();
      if (error && !['PGRST205', '42P01'].includes(error.code)) throw error;
      if (!managed) return resolveAccountCapabilities({ accountId: context.accountId });
      return createManagedMirrorCapabilities(context.accountId);
    }
    return createLegacyPlatformAdminCapabilities(context.accountId);
  }
}

export async function requireAccountFeature(
  feature: AdvancedFeatureKey,
  minRole: AccountRole = 'viewer'
) {
  const context =
    minRole === 'viewer'
      ? await getCurrentAccount()
      : await requireRole(minRole);
  const capabilities = await loadCallerAccountCapabilities(context);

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
