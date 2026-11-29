import type { AccountCapabilities } from './capabilities';
import { ADVANCED_FEATURE_KEYS } from './capabilities';

// Use the authenticated server resolver, including its explicit legacy-schema
// compatibility. Never infer advanced access from the browser's admin flag.
export async function fetchAccountCapabilities(
  accountId: string,
  request: typeof fetch = fetch
): Promise<AccountCapabilities> {
  const response = await request('/api/account/capabilities', {
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok)
    throw new Error(`Capabilities request failed (${response.status})`);
  const { capabilities } = await response.json();
  if (
    !capabilities ||
    capabilities.accountId !== accountId ||
    !['base', 'advanced'].includes(capabilities.product) ||
    typeof capabilities.products?.base !== 'boolean' ||
    typeof capabilities.products?.advanced !== 'boolean' ||
    !ADVANCED_FEATURE_KEYS.every(
      (key) => typeof capabilities.features?.[key] === 'boolean'
    )
  )
    throw new Error('Invalid account capabilities response');
  return capabilities;
}
