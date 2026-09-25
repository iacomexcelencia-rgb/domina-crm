import assert from 'node:assert/strict';

import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const expectedProjectRef = process.env.DOMINA_VERIFY_PROJECT_REF;
const accountId = process.env.DOMINA_VERIFY_ACCOUNT_ID;

if (!url || !serviceRoleKey || !expectedProjectRef || !accountId) {
  throw new Error('Managed AI staging verification environment is incomplete');
}
if (!url.includes(`//${expectedProjectRef}.supabase.co`)) {
  throw new Error(`Refusing to verify unexpected Supabase project: ${url}`);
}

const db = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const run = `part2-${Date.now()}`;
const oldPeriodStart = '2000-01-01';
const oldPeriodEnd = '2000-02-01';

const { data: profile, error: profileError } = await db
  .from('profiles')
  .select('id,user_id')
  .eq('account_id', accountId)
  .in('account_role', ['owner', 'admin'])
  .limit(1)
  .single();
if (profileError) throw profileError;

const [
  { data: originalPolicy },
  { data: originalRollouts },
  { data: originalPool },
] = await Promise.all([
  db
    .from('ai_account_policies')
    .select('*')
    .eq('account_id', accountId)
    .single(),
  db
    .from('account_feature_rollouts')
    .select('*')
    .eq('account_id', accountId)
    .in('feature_key', ['crm_ai', 'sales_actions']),
  db.from('sales_assignment_pool').select('*').eq('account_id', accountId),
]);
if (!originalPolicy || !originalRollouts)
  throw new Error('Original staging state missing');

let pipelineId: string | null = null;
let contactId: string | null = null;
let conversationId: string | null = null;
let dealId: string | null = null;
let insightId: string | null = null;
let alertBalanceId: string | null = null;

try {
  for (const featureKey of ['crm_ai', 'sales_actions']) {
    const { error } = await db
      .from('account_feature_rollouts')
      .update({ is_enabled: true })
      .eq('account_id', accountId)
      .eq('feature_key', featureKey);
    if (error) throw error;
  }
  const { error: policyError } = await db
    .from('ai_account_policies')
    .update({
      managed_ai_enabled: true,
      spend_alert_percent: 50,
      allow_fill_empty_fields: true,
      allow_create_tasks: true,
      allow_update_score: true,
      allow_assign_responsible: true,
    })
    .eq('account_id', accountId);
  if (policyError) throw policyError;

  const limits = await Promise.all([
    db.rpc('consume_ai_rate_limit', {
      target_account_id: accountId,
      target_operation_key: run,
      target_limit: 2,
      target_window_seconds: 60,
    }),
    db.rpc('consume_ai_rate_limit', {
      target_account_id: accountId,
      target_operation_key: run,
      target_limit: 2,
      target_window_seconds: 60,
    }),
  ]);
  for (const result of limits) {
    if (result.error) throw result.error;
    assert.equal(result.data, true);
  }
  const third = await db.rpc('consume_ai_rate_limit', {
    target_account_id: accountId,
    target_operation_key: run,
    target_limit: 2,
    target_window_seconds: 60,
  });
  if (third.error) throw third.error;
  assert.equal(third.data, false);

  const { data: alertBalance, error: alertBalanceError } = await db
    .from('ai_credit_balances')
    .insert({
      account_id: accountId,
      period_start: oldPeriodStart,
      period_end: oldPeriodEnd,
      included_credits: 100,
    })
    .select('id')
    .single();
  if (alertBalanceError) throw alertBalanceError;
  alertBalanceId = alertBalance.id;
  const { error: consumeError } = await db
    .from('ai_credit_balances')
    .update({ consumed_credits: 60 })
    .eq('id', alertBalanceId);
  if (consumeError) throw consumeError;
  const [{ count: alertCount }, { count: notificationCount }] =
    await Promise.all([
      db
        .from('ai_spend_alert_events')
        .select('id', { count: 'exact', head: true })
        .eq('balance_id', alertBalanceId),
      db
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('type', 'ai_spend_alert'),
    ]);
  assert.equal(alertCount, 1);
  assert.ok((notificationCount ?? 0) >= 1);

  const { data: contact, error: contactError } = await db
    .from('contacts')
    .insert({
      account_id: accountId,
      user_id: profile.user_id,
      phone: `verify-${Date.now()}`,
    })
    .select('id')
    .single();
  if (contactError) throw contactError;
  contactId = contact.id;

  const { data: conversation, error: conversationError } = await db
    .from('conversations')
    .insert({
      account_id: accountId,
      user_id: profile.user_id,
      contact_id: contactId,
    })
    .select('id')
    .single();
  if (conversationError) throw conversationError;
  conversationId = conversation.id;

  const { data: pipeline, error: pipelineError } = await db
    .from('pipelines')
    .insert({ account_id: accountId, user_id: profile.user_id, name: run })
    .select('id')
    .single();
  if (pipelineError) throw pipelineError;
  pipelineId = pipeline.id;
  const { data: stage, error: stageError } = await db
    .from('pipeline_stages')
    .insert({
      pipeline_id: pipelineId,
      name: 'Verificação',
      win_probability: 30,
    })
    .select('id')
    .single();
  if (stageError) throw stageError;
  const { data: deal, error: dealError } = await db
    .from('deals')
    .insert({
      account_id: accountId,
      user_id: profile.user_id,
      pipeline_id: pipelineId,
      stage_id: stage.id,
      contact_id: contactId,
      conversation_id: conversationId,
      title: run,
      status: 'open',
    })
    .select('id')
    .single();
  if (dealError) throw dealError;
  dealId = deal.id;

  const { data: insight, error: insightError } = await db
    .from('ai_conversation_insights')
    .insert({
      account_id: accountId,
      conversation_id: conversationId,
      summary: 'Verificação reversível',
      sentiment: 'positive',
      risk_level: 'low',
      qualification_score: 82,
      extracted_fields: {
        nome: 'Contato de verificação',
        empresa: 'Empresa de verificação',
        email: 'verify@staging.domina.invalid',
      },
      suggested_next_task: 'Retornar contato de verificação',
      model: 'verification-only',
    })
    .select('id')
    .single();
  if (insightError) throw insightError;
  insightId = insight.id;

  const firstApply = await db.rpc('apply_ai_conversation_actions', {
    target_insight_id: insightId,
    target_idempotency_prefix: run,
  });
  if (firstApply.error) throw firstApply.error;
  assert.equal(firstApply.data.applied.length, 4);
  const secondApply = await db.rpc('apply_ai_conversation_actions', {
    target_insight_id: insightId,
    target_idempotency_prefix: run,
  });
  if (secondApply.error) throw secondApply.error;
  assert.equal(secondApply.data.applied.length, 0);

  const [
    { data: updatedContact },
    { data: updatedDeal },
    { count: taskCount },
    { count: auditCount },
  ] = await Promise.all([
    db
      .from('contacts')
      .select('name,company,email')
      .eq('id', contactId)
      .single(),
    db
      .from('deals')
      .select('score,assigned_to,status,value')
      .eq('id', dealId)
      .single(),
    db
      .from('sales_tasks')
      .select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId),
    db
      .from('ai_action_events')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .like('idempotency_key', `${run}:%`),
  ]);
  assert.equal(updatedContact?.name, 'Contato de verificação');
  assert.equal(updatedContact?.company, 'Empresa de verificação');
  assert.equal(updatedContact?.email, 'verify@staging.domina.invalid');
  assert.equal(Number(updatedDeal?.score), 82);
  assert.ok(updatedDeal?.assigned_to);
  assert.equal(updatedDeal?.status, 'open');
  assert.equal(Number(updatedDeal?.value), 0);
  assert.equal(taskCount, 1);
  assert.equal(auditCount, 4);

  console.log(
    JSON.stringify({
      ok: true,
      projectRef: expectedProjectRef,
      durableRateLimit: true,
      spendAlertOncePerThreshold: true,
      allowedAutonomiesApplied: 4,
      autonomyIdempotent: true,
      highRiskFieldsUntouched: true,
      providerCalls: 0,
    })
  );
} finally {
  if (insightId)
    await db.from('ai_conversation_insights').delete().eq('id', insightId);
  if (conversationId) {
    await db
      .from('ai_action_events')
      .delete()
      .eq('conversation_id', conversationId);
    await db.from('sales_tasks').delete().eq('conversation_id', conversationId);
  }
  if (dealId) await db.from('deals').delete().eq('id', dealId);
  if (pipelineId) await db.from('pipelines').delete().eq('id', pipelineId);
  if (conversationId)
    await db.from('conversations').delete().eq('id', conversationId);
  if (contactId) await db.from('contacts').delete().eq('id', contactId);
  if (alertBalanceId)
    await db.from('ai_credit_balances').delete().eq('id', alertBalanceId);
  await db
    .from('ai_rate_limit_buckets')
    .delete()
    .eq('account_id', accountId)
    .eq('operation_key', run);

  await db.from('sales_assignment_pool').delete().eq('account_id', accountId);
  if (originalPool?.length)
    await db.from('sales_assignment_pool').insert(originalPool);
  await db
    .from('ai_account_policies')
    .update({
      managed_ai_enabled: originalPolicy.managed_ai_enabled,
      monthly_included_credits: originalPolicy.monthly_included_credits,
      spend_alert_percent: originalPolicy.spend_alert_percent,
      allow_fill_empty_fields: originalPolicy.allow_fill_empty_fields,
      allow_create_tasks: originalPolicy.allow_create_tasks,
      allow_update_score: originalPolicy.allow_update_score,
      allow_assign_responsible: originalPolicy.allow_assign_responsible,
      updated_by: originalPolicy.updated_by,
    })
    .eq('account_id', accountId);
  for (const rollout of originalRollouts) {
    await db
      .from('account_feature_rollouts')
      .update({
        is_enabled: rollout.is_enabled,
        limits: rollout.limits,
        updated_by: rollout.updated_by,
      })
      .eq('account_id', accountId)
      .eq('feature_key', rollout.feature_key);
  }
}
