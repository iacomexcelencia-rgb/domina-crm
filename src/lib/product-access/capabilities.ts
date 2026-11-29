export const PRODUCT_CODES = ['base', 'advanced'] as const;

export type ProductCode = (typeof PRODUCT_CODES)[number];

export const ADVANCED_FEATURE_KEYS = [
  'broadcasts',
  'automations',
  'flows',
  'agents',
  'sales_actions',
  'crm_ai',
  'advanced_analytics',
  'google_integrations',
  'commercial_proposals',
  'omnichannel',
] as const;

export type AdvancedFeatureKey = (typeof ADVANCED_FEATURE_KEYS)[number];

const LEGACY_PLATFORM_ADMIN_FEATURES = [
  'broadcasts',
  'automations',
  'flows',
  'agents',
] as const satisfies readonly AdvancedFeatureKey[];

export function isLegacyPlatformAdminFeature(
  feature: AdvancedFeatureKey
): boolean {
  return LEGACY_PLATFORM_ADMIN_FEATURES.some((item) => item === feature);
}

export function isMissingCapabilitiesSchemaError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  return (
    (error?.code === 'PGRST205' || error?.code === '42P01') &&
    /account_product_entitlements|account_feature_rollouts/.test(
      error.message ?? ''
    )
  );
}

export function isMissingCapabilitiesRpcError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  return (
    error?.code === 'PGRST202' &&
    /public\.account_has_feature\(/.test(error.message ?? '')
  );
}

export interface ProductEntitlementRow {
  product_code: string;
  is_active: boolean;
  limits?: unknown;
}

export interface FeatureRolloutRow {
  feature_key: string;
  is_enabled: boolean;
  limits?: unknown;
}

export interface AccountCapabilities {
  accountId: string;
  product: ProductCode;
  products: Record<ProductCode, boolean>;
  features: Record<AdvancedFeatureKey, boolean>;
  limits: Record<string, number | boolean | string | null>;
  consumption: Record<string, number>;
  permissions: Record<string, boolean>;
}

function emptyFeatures(): Record<AdvancedFeatureKey, boolean> {
  return Object.fromEntries(
    ADVANCED_FEATURE_KEYS.map((key) => [key, false])
  ) as Record<AdvancedFeatureKey, boolean>;
}

function safeObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function mergeLimits(target: AccountCapabilities['limits'], value: unknown) {
  for (const [key, candidate] of Object.entries(safeObject(value))) {
    if (
      candidate === null ||
      typeof candidate === 'number' ||
      typeof candidate === 'boolean' ||
      typeof candidate === 'string'
    ) {
      target[key] = candidate;
    }
  }
}

export function createBaseCapabilities(accountId: string): AccountCapabilities {
  return {
    accountId,
    product: 'base',
    products: { base: true, advanced: false },
    features: emptyFeatures(),
    limits: {},
    consumption: {},
    permissions: {},
  };
}

// Temporary compatibility for the four modules that platform admins could use
// before the account-capabilities migration. Never use this for regular accounts
// or for newer Advanced features that require their own database schema.
export function createLegacyPlatformAdminCapabilities(
  accountId: string
): AccountCapabilities {
  const capabilities = createBaseCapabilities(accountId);
  capabilities.product = 'advanced';
  capabilities.products.advanced = true;
  for (const feature of LEGACY_PLATFORM_ADMIN_FEATURES) {
    capabilities.features[feature] = true;
  }
  return capabilities;
}

export function resolveAccountCapabilities(input: {
  accountId: string;
  products?: ProductEntitlementRow[] | null;
  features?: FeatureRolloutRow[] | null;
}): AccountCapabilities {
  const capabilities = createBaseCapabilities(input.accountId);

  for (const row of input.products ?? []) {
    if (row.product_code === 'base') {
      capabilities.products.base = row.is_active;
      mergeLimits(capabilities.limits, row.limits);
    }
    if (row.product_code === 'advanced') {
      capabilities.products.advanced = row.is_active;
      mergeLimits(capabilities.limits, row.limits);
    }
  }

  // Base is a permanent safety floor. An absent or malformed row must never
  // make an existing company lose the CRM it already uses.
  capabilities.products.base = true;
  capabilities.product = capabilities.products.advanced ? 'advanced' : 'base';

  for (const row of input.features ?? []) {
    if (
      !ADVANCED_FEATURE_KEYS.includes(row.feature_key as AdvancedFeatureKey)
    ) {
      continue;
    }
    const key = row.feature_key as AdvancedFeatureKey;
    capabilities.features[key] =
      capabilities.products.advanced && row.is_enabled === true;
    mergeLimits(capabilities.limits, row.limits);
  }

  return capabilities;
}

export function hasAccountFeature(
  capabilities: AccountCapabilities | null | undefined,
  feature: AdvancedFeatureKey
): boolean {
  return capabilities?.features[feature] === true;
}

export function hasManagedScheduling(accountId: string | null, capabilities: AccountCapabilities | null) {
  return accountId === '871ea986-9d9b-4d7b-a0f8-da44687a1de3' ||
    (capabilities?.accountId === accountId && capabilities?.limits.managed_scheduling === true);
}

export function createManagedMirrorCapabilities(accountId: string): AccountCapabilities {
  const capabilities = createBaseCapabilities(accountId);
  capabilities.product = 'advanced';
  capabilities.products.advanced = true;
  capabilities.features.agents = true;
  capabilities.limits.managed_scheduling = true;
  capabilities.limits.mirror_only = true;
  return capabilities;
}
