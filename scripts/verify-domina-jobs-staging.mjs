import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import { createClient } from '@supabase/supabase-js';

const url = process.env.STAGING_SUPABASE_URL;
const serviceRoleKey = process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceRoleKey) {
  throw new Error('Staging Supabase URL and service role key are required');
}
if (!url.includes('ovrgampkdffguhkwqgym.supabase.co')) {
  throw new Error('Refusing to run the jobs gate outside DOMINA staging');
}

const admin = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const suffix = `${Date.now()}-${randomBytes(3).toString('hex')}`;
let userId;
let accountId;

try {
  const { data: created, error: createError } =
    await admin.auth.admin.createUser({
      email: `jobs-${suffix}@staging.domina.invalid`,
      password: `${randomBytes(18).toString('base64url')}aA1!`,
      email_confirm: true,
      user_metadata: { full_name: 'DOMINA jobs staging gate' },
    });
  if (createError || !created.user) {
    throw createError ?? new Error('Jobs fixture user was not created');
  }
  userId = created.user.id;

  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('account_id')
    .eq('user_id', userId)
    .single();
  if (profileError || !profile?.account_id) {
    throw profileError ?? new Error('Jobs fixture account was not provisioned');
  }
  accountId = profile.account_id;

  const { error: accountError } = await admin
    .from('accounts')
    .update({
      billing_status: 'active',
      subscription_ends_at: new Date(Date.now() + 86_400_000).toISOString(),
    })
    .eq('id', accountId);
  if (accountError) throw accountError;

  const { error: productError } = await admin.rpc(
    'set_account_product_entitlement',
    {
      target_account_id: accountId,
      target_product_code: 'advanced',
      target_is_active: true,
      target_limits: {},
      actor_user_id: userId,
      change_reason: 'Automated jobs worker staging gate',
    }
  );
  if (productError) throw productError;

  for (const feature of ['sales_actions', 'automations']) {
    const { error } = await admin.rpc('set_account_feature_rollout', {
      target_account_id: accountId,
      target_feature_key: feature,
      target_is_enabled: true,
      target_limits: {},
      actor_user_id: userId,
      change_reason: 'Automated jobs worker staging gate',
    });
    if (error) throw error;
  }

  const idempotencyKey = `jobs-gate:${suffix}`;
  const { data: job, error: jobError } = await admin
    .from('background_jobs')
    .insert({
      account_id: accountId,
      feature_key: 'sales_actions',
      job_type: 'automation_trigger',
      idempotency_key: idempotencyKey,
      payload: {
        trigger_type: 'deal_stalled',
        context: { gate: true },
      },
    })
    .select('id')
    .single();
  if (jobError || !job) {
    throw jobError ?? new Error('Jobs gate could not enqueue its fixture');
  }

  const worker = spawnSync(
    process.execPath,
    [
      resolve('node_modules/tsx/dist/cli.mjs'),
      resolve('workers/domina-jobs/index.mts'),
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NEXT_PUBLIC_SUPABASE_URL: url,
        SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
        DOMINA_JOBS_WORKER_ENABLED: 'true',
        DOMINA_JOBS_RUN_ONCE: 'true',
        DOMINA_JOBS_WORKER_ID: `staging-gate-${suffix}`,
      },
      encoding: 'utf8',
      timeout: 30_000,
    }
  );
  if (worker.error || worker.status !== 0) {
    throw worker.error ?? new Error(worker.stderr || 'Jobs worker failed');
  }

  const { data: completed, error: completedError } = await admin
    .from('background_jobs')
    .select('status,completed_at,last_error')
    .eq('id', job.id)
    .single();
  if (
    completedError ||
    completed?.status !== 'completed' ||
    !completed.completed_at ||
    completed.last_error
  ) {
    throw completedError ?? new Error('Jobs worker did not complete the job');
  }

  console.log(
    JSON.stringify({
      ok: true,
      separateWorkerBooted: true,
      salesFeatureChecked: true,
      automationJobCompleted: true,
      mirrorProcessUsed: false,
    })
  );
} finally {
  if (accountId) await admin.from('accounts').delete().eq('id', accountId);
  if (userId) await admin.auth.admin.deleteUser(userId);
}
