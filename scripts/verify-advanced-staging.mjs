import { randomBytes } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';

const url = process.env.STAGING_SUPABASE_URL;
const anonKey = process.env.STAGING_SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY;

if (!url || !anonKey || !serviceRoleKey) {
  throw new Error('Staging Supabase URL and keys are required');
}

const admin = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const suffix = `${Date.now()}-${randomBytes(3).toString('hex')}`;
const password = `${randomBytes(18).toString('base64url')}aA1!`;
const fixtures = [
  { kind: 'base', email: `base-${suffix}@staging.domina.invalid` },
  { kind: 'advanced', email: `advanced-${suffix}@staging.domina.invalid` },
];
const createdUsers = [];
const createdAccounts = [];

async function createFixture(fixture) {
  const { data, error } = await admin.auth.admin.createUser({
    email: fixture.email,
    password,
    email_confirm: true,
    user_metadata: { full_name: `DOMINA ${fixture.kind} staging` },
  });
  if (error || !data.user) throw error ?? new Error('User was not created');
  createdUsers.push(data.user.id);

  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('account_id')
    .eq('user_id', data.user.id)
    .single();
  if (profileError || !profile?.account_id) {
    throw profileError ?? new Error('Account profile was not provisioned');
  }
  createdAccounts.push(profile.account_id);

  const { error: accountError } = await admin
    .from('accounts')
    .update({
      name: `Fixture ${fixture.kind} ${suffix}`,
      billing_status: 'active',
      billing_period: 'monthly',
      subscription_started_at: new Date().toISOString(),
      subscription_ends_at: new Date(Date.now() + 86_400_000).toISOString(),
    })
    .eq('id', profile.account_id);
  if (accountError) throw accountError;

  return { ...fixture, userId: data.user.id, accountId: profile.account_id };
}

async function signIn(fixture) {
  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({
    email: fixture.email,
    password,
  });
  if (error) throw error;
  return client;
}

try {
  const base = await createFixture(fixtures[0]);
  const advanced = await createFixture(fixtures[1]);

  const { error: productError } = await admin.rpc(
    'set_account_product_entitlement',
    {
      target_account_id: advanced.accountId,
      target_product_code: 'advanced',
      target_is_active: true,
      target_limits: { ai_monthly_credits: 1000 },
      actor_user_id: advanced.userId,
      change_reason: 'Automated staging gate',
    }
  );
  if (productError) throw productError;

  for (const feature of ['broadcasts', 'automations', 'flows', 'agents']) {
    const { error } = await admin.rpc('set_account_feature_rollout', {
      target_account_id: advanced.accountId,
      target_feature_key: feature,
      target_is_enabled: true,
      target_limits: {},
      actor_user_id: advanced.userId,
      change_reason: 'Automated staging gate',
    });
    if (error) throw error;
  }

  const baseClient = await signIn(base);
  const advancedClient = await signIn(advanced);
  const [baseFeature, advancedFeature] = await Promise.all([
    baseClient.rpc('account_has_feature', {
      target_account_id: base.accountId,
      target_feature_key: 'flows',
    }),
    advancedClient.rpc('account_has_feature', {
      target_account_id: advanced.accountId,
      target_feature_key: 'flows',
    }),
  ]);
  if (baseFeature.error || baseFeature.data !== false) {
    throw new Error('Base account unexpectedly received an advanced feature');
  }
  if (advancedFeature.error || advancedFeature.data !== true) {
    throw new Error('Advanced fixture did not receive the enabled feature');
  }

  const baseInsert = await baseClient.from('flows').insert({
    account_id: base.accountId,
    user_id: base.userId,
    name: 'must be blocked',
    status: 'draft',
    trigger_type: 'manual',
    trigger_config: {},
  });
  if (!baseInsert.error) {
    throw new Error('Base account bypassed the flows RLS gate');
  }

  const advancedInsert = await advancedClient
    .from('flows')
    .insert({
      account_id: advanced.accountId,
      user_id: advanced.userId,
      name: 'staging capability proof',
      status: 'draft',
      trigger_type: 'manual',
      trigger_config: {},
    })
    .select('id')
    .single();
  if (advancedInsert.error || !advancedInsert.data) {
    throw advancedInsert.error ?? new Error('Advanced RLS insert failed');
  }

  const [{ count: whatsappConfigs }, { count: jobs }] = await Promise.all([
    admin.from('whatsapp_config').select('id', { count: 'exact', head: true }),
    admin.from('background_jobs').select('id', { count: 'exact', head: true }),
  ]);
  if ((whatsappConfigs ?? 0) !== 0) {
    throw new Error('Staging unexpectedly contains WhatsApp or Mirror state');
  }
  if ((jobs ?? 0) !== 0) {
    throw new Error('Stage 0 must not enqueue background jobs');
  }

  console.log(
    JSON.stringify({
      ok: true,
      baseBlocked: true,
      advancedAllowed: true,
      whatsappIsolated: true,
      backgroundJobsIdle: true,
    })
  );
} finally {
  if (createdAccounts.length) {
    await admin.from('accounts').delete().in('id', createdAccounts);
  }
  for (const userId of createdUsers) {
    await admin.auth.admin.deleteUser(userId);
  }
}
