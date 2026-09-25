import { randomBytes } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';

const url = process.env.STAGING_SUPABASE_URL;
const anonKey = process.env.STAGING_SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY;

if (!url || !anonKey || !serviceRoleKey) {
  throw new Error('Staging Supabase URL and keys are required');
}
if (!url.includes('ovrgampkdffguhkwqgym.supabase.co')) {
  throw new Error('Refusing to run the sales gate outside DOMINA staging');
}

const admin = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const suffix = `${Date.now()}-${randomBytes(3).toString('hex')}`;
const password = `${randomBytes(18).toString('base64url')}aA1!`;
const createdUsers = [];
const createdAccounts = [];

async function createFixture(kind) {
  const email = `${kind}-sales-${suffix}@staging.domina.invalid`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: `DOMINA ${kind} sales gate` },
  });
  if (error || !data.user) throw error ?? new Error('User was not created');
  createdUsers.push(data.user.id);

  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('id,account_id')
    .eq('user_id', data.user.id)
    .single();
  if (profileError || !profile?.account_id) {
    throw profileError ?? new Error('Account profile was not provisioned');
  }
  createdAccounts.push(profile.account_id);

  const { error: accountError } = await admin
    .from('accounts')
    .update({
      name: `Sales gate ${kind} ${suffix}`,
      billing_status: 'active',
      billing_period: 'monthly',
      subscription_started_at: new Date().toISOString(),
      subscription_ends_at: new Date(Date.now() + 86_400_000).toISOString(),
    })
    .eq('id', profile.account_id);
  if (accountError) throw accountError;

  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: signInError } = await client.auth.signInWithPassword({
    email,
    password,
  });
  if (signInError) throw signInError;

  return {
    client,
    accountId: profile.account_id,
    profileId: profile.id,
    userId: data.user.id,
  };
}

async function enableAdvancedSales(fixture) {
  const { error: productError } = await admin.rpc(
    'set_account_product_entitlement',
    {
      target_account_id: fixture.accountId,
      target_product_code: 'advanced',
      target_is_active: true,
      target_limits: {},
      actor_user_id: fixture.userId,
      change_reason: 'Automated Part 1 staging gate',
    }
  );
  if (productError) throw productError;

  for (const feature of ['sales_actions', 'automations']) {
    const { error } = await admin.rpc('set_account_feature_rollout', {
      target_account_id: fixture.accountId,
      target_feature_key: feature,
      target_is_enabled: true,
      target_limits: {},
      actor_user_id: fixture.userId,
      change_reason: 'Automated Part 1 staging gate',
    });
    if (error) throw error;
  }
}

async function insertOne(client, table, values, columns = '*') {
  const result = await client.from(table).insert(values).select(columns).single();
  if (result.error || !result.data) {
    throw result.error ?? new Error(`Could not insert ${table}`);
  }
  return result.data;
}

try {
  const base = await createFixture('base');
  const advanced = await createFixture('advanced');
  await enableAdvancedSales(advanced);

  const baseInsert = await base.client.from('sales_tasks').insert({
    account_id: base.accountId,
    created_by: base.userId,
    title: 'must be blocked',
  });
  if (!baseInsert.error) {
    throw new Error('Base account bypassed the sales_tasks gate');
  }

  const contact = await insertOne(advanced.client, 'contacts', {
    account_id: advanced.accountId,
    user_id: advanced.userId,
    name: 'Lead do gate Parte 1',
    phone: `5579${String(Date.now()).slice(-9)}`,
  });
  const pipeline = await insertOne(advanced.client, 'pipelines', {
    account_id: advanced.accountId,
    user_id: advanced.userId,
    name: 'Funil gate Parte 1',
  });
  const firstStage = await insertOne(advanced.client, 'pipeline_stages', {
    pipeline_id: pipeline.id,
    name: 'Entrada',
    position: 0,
    win_probability: 25,
  });
  const secondStage = await insertOne(advanced.client, 'pipeline_stages', {
    pipeline_id: pipeline.id,
    name: 'Qualificado',
    position: 1,
    win_probability: 45,
  });
  const deal = await insertOne(advanced.client, 'deals', {
    account_id: advanced.accountId,
    user_id: advanced.userId,
    pipeline_id: pipeline.id,
    stage_id: firstStage.id,
    contact_id: contact.id,
    title: 'Negócio do gate Parte 1',
    value: 790,
    currency: 'BRL',
    status: 'open',
  });

  const initialQueue = await advanced.client
    .from('sales_work_queue')
    .select('*')
    .eq('deal_id', deal.id)
    .single();
  if (initialQueue.error || !initialQueue.data?.is_unassigned) {
    throw initialQueue.error ?? new Error('Open deal was missing from queue');
  }
  if (!initialQueue.data.has_no_next_action) {
    throw new Error('Deal without task was not marked as missing next action');
  }

  const assignments = await Promise.all([
    advanced.client.rpc('assign_deal_round_robin', {
      target_deal_id: deal.id,
    }),
    advanced.client.rpc('assign_deal_round_robin', {
      target_deal_id: deal.id,
    }),
  ]);
  for (const assignment of assignments) {
    if (assignment.error) throw assignment.error;
  }
  if (assignments[0].data !== assignments[1].data) {
    throw new Error('Concurrent assignment changed the owner of one deal');
  }
  const pool = await advanced.client
    .from('sales_assignment_pool')
    .select('assignment_count')
    .eq('account_id', advanced.accountId)
    .eq('profile_id', advanced.profileId)
    .single();
  if (pool.error || pool.data?.assignment_count !== 1) {
    throw pool.error ?? new Error('Concurrent assignment was counted twice');
  }

  const dueAt = new Date(Date.now() + 86_400_000).toISOString();
  const task = await insertOne(advanced.client, 'sales_tasks', {
    account_id: advanced.accountId,
    created_by: advanced.userId,
    assigned_to: advanced.profileId,
    contact_id: contact.id,
    deal_id: deal.id,
    title: 'Próxima ação principal',
    due_at: dueAt,
    is_primary: true,
  });
  const duplicatePrimary = await advanced.client.from('sales_tasks').insert({
    account_id: advanced.accountId,
    created_by: advanced.userId,
    assigned_to: advanced.profileId,
    contact_id: contact.id,
    deal_id: deal.id,
    title: 'Must conflict',
    due_at: dueAt,
    is_primary: true,
  });
  if (!duplicatePrimary.error || duplicatePrimary.error.code !== '23505') {
    throw new Error('Second open primary task was not rejected');
  }

  const overdueAt = new Date(Date.now() - 86_400_000).toISOString();
  const overdueUpdate = await advanced.client
    .from('sales_tasks')
    .update({ due_at: overdueAt })
    .eq('id', task.id);
  if (overdueUpdate.error) throw overdueUpdate.error;

  const overdueQueue = await advanced.client
    .from('sales_work_queue')
    .select('is_overdue,queue_reason')
    .eq('deal_id', deal.id)
    .single();
  if (overdueQueue.error || !overdueQueue.data?.is_overdue) {
    throw overdueQueue.error ?? new Error('Overdue follow-up was not flagged');
  }

  const stageUpdate = await advanced.client
    .from('deals')
    .update({ stage_id: secondStage.id })
    .eq('id', deal.id);
  if (stageUpdate.error) throw stageUpdate.error;

  const scoreResult = await advanced.client.rpc('recalculate_deal_score', {
    target_deal_id: deal.id,
  });
  if (scoreResult.error || scoreResult.data !== 35) {
    throw scoreResult.error ?? new Error(`Unexpected score ${scoreResult.data}`);
  }

  const events = await advanced.client
    .from('deal_events')
    .select('id,event_type')
    .eq('deal_id', deal.id);
  if (events.error) throw events.error;
  const eventTypes = new Set((events.data ?? []).map((event) => event.event_type));
  for (const required of [
    'created',
    'assignee_changed',
    'task_created',
    'task_updated',
    'stage_changed',
    'score_changed',
  ]) {
    if (!eventTypes.has(required)) {
      throw new Error(`Missing immutable deal event: ${required}`);
    }
  }
  const immutableAttempt = await advanced.client
    .from('deal_events')
    .update({ metadata: { tampered: true } })
    .eq('id', events.data[0].id);
  if (!immutableAttempt.error) {
    throw new Error('Authenticated user modified immutable deal history');
  }

  const crossAccountRead = await base.client
    .from('sales_tasks')
    .select('id')
    .eq('id', task.id);
  if (crossAccountRead.error || (crossAccountRead.data ?? []).length !== 0) {
    throw crossAccountRead.error ?? new Error('Task leaked across accounts');
  }

  const jobs = await admin
    .from('background_jobs')
    .select('feature_key,idempotency_key')
    .eq('account_id', advanced.accountId)
    .eq('job_type', 'automation_trigger');
  if (jobs.error) throw jobs.error;
  if (
    (jobs.data ?? []).length === 0 ||
    jobs.data.some((job) => job.feature_key !== 'sales_actions')
  ) {
    throw new Error('Sales automation jobs do not obey the sales kill switch');
  }

  const whatsapp = await admin
    .from('whatsapp_config')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', advanced.accountId);
  if (whatsapp.error || (whatsapp.count ?? 0) !== 0) {
    throw whatsapp.error ?? new Error('Sales gate touched WhatsApp state');
  }

  console.log(
    JSON.stringify({
      ok: true,
      baseBlocked: true,
      queueCoversEveryOpenDeal: true,
      concurrentAssignmentIdempotent: true,
      onePrimaryActionEnforced: true,
      immutableHistoryVerified: true,
      accountIsolationVerified: true,
      salesKillSwitchVerified: true,
      scoreRulesVerified: true,
      whatsappUntouched: true,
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
