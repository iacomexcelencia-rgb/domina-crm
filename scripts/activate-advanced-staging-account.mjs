import { createClient } from '@supabase/supabase-js';

const url =
  process.env.STAGING_SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey =
  process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY ??
  process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.argv[2]?.trim().toLowerCase();
const activateInternalBilling = process.argv.includes(
  '--activate-internal-billing'
);
const enableSalesActions = process.argv.includes('--enable-sales-actions');
const enableCrmAi = process.argv.includes('--enable-crm-ai');
const enableAdvancedAnalytics = process.argv.includes(
  '--enable-advanced-analytics'
);
const enableGoogleIntegrations = process.argv.includes(
  '--enable-google-integrations'
);
const enableCommercialProposals =
  process.argv.includes('--enable-commercial-proposals') ||
  process.argv.includes('commercial-proposals');
const configureManagedAiPreview = process.argv.includes(
  '--configure-managed-ai-preview'
);
const enabledFeatures = [
  'broadcasts',
  'automations',
  'flows',
  'agents',
  ...(enableSalesActions ? ['sales_actions'] : []),
  ...(enableCrmAi ? ['crm_ai'] : []),
  ...(enableAdvancedAnalytics ? ['advanced_analytics'] : []),
  ...(enableGoogleIntegrations ? ['google_integrations'] : []),
  ...(enableCommercialProposals ? ['commercial_proposals'] : []),
];

if (!url || !serviceRoleKey || !email) {
  throw new Error(
    'Usage: STAGING_SUPABASE_URL=... STAGING_SUPABASE_SERVICE_ROLE_KEY=... node scripts/activate-advanced-staging-account.mjs <email>'
  );
}

if (!url.includes('ovrgampkdffguhkwqgym.supabase.co')) {
  throw new Error('Refusing to activate an account outside DOMINA staging');
}

const admin = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

let targetUser = null;
for (let page = 1; page <= 20 && !targetUser; page += 1) {
  const { data, error } = await admin.auth.admin.listUsers({
    page,
    perPage: 100,
  });
  if (error) throw error;
  targetUser = data.users.find((user) => user.email?.toLowerCase() === email);
  if (data.users.length < 100) break;
}

if (!targetUser) {
  throw new Error(`No staging user found for ${email}`);
}

const { data: profile, error: profileError } = await admin
  .from('profiles')
  .select('account_id')
  .eq('user_id', targetUser.id)
  .single();
if (profileError || !profile?.account_id) {
  throw profileError ?? new Error('Staging profile has no account');
}

const accountId = profile.account_id;

if (activateInternalBilling) {
  const now = new Date();
  const subscriptionEndsAt = new Date(now);
  subscriptionEndsAt.setUTCFullYear(subscriptionEndsAt.getUTCFullYear() + 1);

  const { error: accountError } = await admin
    .from('accounts')
    .update({
      billing_status: 'active',
      billing_period: 'annual',
      subscription_started_at: now.toISOString(),
      subscription_ends_at: subscriptionEndsAt.toISOString(),
      manual_billing_note: 'Non-billable internal staging access',
      billing_updated_at: now.toISOString(),
    })
    .eq('id', accountId);
  if (accountError) throw accountError;
}

for (const productCode of ['base', 'advanced']) {
  const { error } = await admin.rpc('set_account_product_entitlement', {
    target_account_id: accountId,
    target_product_code: productCode,
    target_is_active: true,
    target_limits:
      productCode === 'advanced' ? { ai_monthly_credits: 1000 } : {},
    actor_user_id: targetUser.id,
    change_reason: 'Internal staging account activation',
  });
  if (error) throw error;
}

for (const featureKey of enabledFeatures) {
  const { error } = await admin.rpc('set_account_feature_rollout', {
    target_account_id: accountId,
    target_feature_key: featureKey,
    target_is_enabled: true,
    target_limits: {},
    actor_user_id: targetUser.id,
    change_reason: 'Internal staging account activation',
  });
  if (error) throw error;
}

if (configureManagedAiPreview) {
  if (!enableCrmAi) {
    throw new Error('--configure-managed-ai-preview requires --enable-crm-ai');
  }

  const { error } = await admin.rpc('set_account_ai_policy', {
    target_account_id: accountId,
    target_managed_ai_enabled: false,
    target_monthly_included_credits: 1000,
    target_spend_alert_percent: 80,
    target_allow_fill_empty_fields: false,
    target_allow_create_tasks: false,
    target_allow_update_score: false,
    target_allow_assign_responsible: false,
    actor_user_id: targetUser.id,
    change_reason: 'Internal staging preview without provider access',
  });
  if (error) throw error;
}

const [whatsappConfigs, backgroundJobs] = await Promise.all([
  admin
    .from('whatsapp_config')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId),
  admin
    .from('background_jobs')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId),
]);

if (whatsappConfigs.error) throw whatsappConfigs.error;
if (backgroundJobs.error) throw backgroundJobs.error;

console.log(
  JSON.stringify({
    ok: true,
    email,
    product: 'advanced',
    internalBillingActive: activateInternalBilling,
    enabledFeatures,
    managedAiPreviewConfigured: configureManagedAiPreview,
    whatsappConnections: whatsappConfigs.count ?? 0,
    backgroundJobs: backgroundJobs.count ?? 0,
  })
);
