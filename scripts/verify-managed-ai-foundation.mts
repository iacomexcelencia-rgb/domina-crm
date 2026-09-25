import assert from 'node:assert/strict'

import { createClient } from '@supabase/supabase-js'
import WebSocket from 'ws'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const expectedProjectRef = process.env.DOMINA_VERIFY_PROJECT_REF
const accountId = process.env.DOMINA_VERIFY_ACCOUNT_ID

if (!url || !serviceRoleKey || !expectedProjectRef || !accountId) {
  throw new Error(
    'NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DOMINA_VERIFY_PROJECT_REF, and DOMINA_VERIFY_ACCOUNT_ID are required',
  )
}
if (!url.includes(`//${expectedProjectRef}.supabase.co`)) {
  throw new Error(`Refusing to verify unexpected Supabase project: ${url}`)
}

const db = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  realtime: {
    transport: WebSocket as unknown as typeof globalThis.WebSocket,
  },
})
const testRun = `foundation-${Date.now()}`
const model = `domina-${testRun}`
const periodStart = new Date(
  Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
)
  .toISOString()
  .slice(0, 10)

const { data: originalPolicy, error: policyReadError } = await db
  .from('ai_account_policies')
  .select('*')
  .eq('account_id', accountId)
  .single()
if (policyReadError) throw policyReadError

const { data: originalRollout, error: rolloutReadError } = await db
  .from('account_feature_rollouts')
  .select('*')
  .eq('account_id', accountId)
  .eq('feature_key', 'crm_ai')
  .single()
if (rolloutReadError) throw rolloutReadError

const { data: originalBalance, error: balanceReadError } = await db
  .from('ai_credit_balances')
  .select('*')
  .eq('account_id', accountId)
  .eq('period_start', periodStart)
  .maybeSingle()
if (balanceReadError) throw balanceReadError

let rateId: string | null = null

try {
  const { error: rolloutError } = await db
    .from('account_feature_rollouts')
    .update({ is_enabled: true })
    .eq('account_id', accountId)
    .eq('feature_key', 'crm_ai')
  if (rolloutError) throw rolloutError

  const { error: policyError } = await db.rpc('set_account_ai_policy', {
    target_account_id: accountId,
    target_managed_ai_enabled: true,
    target_monthly_included_credits: 100,
    target_spend_alert_percent: 80,
    target_allow_fill_empty_fields: false,
    target_allow_create_tasks: false,
    target_allow_update_score: false,
    target_allow_assign_responsible: false,
    change_reason: testRun,
  })
  if (policyError) throw policyError

  const { error: packageError } = await db.rpc('grant_ai_credit_package', {
    target_account_id: accountId,
    target_credits: 25,
    change_reason: testRun,
  })
  if (packageError) throw packageError

  const [policyAudit, creditAudit] = await Promise.all([
    db
      .from('ai_policy_events')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('reason', testRun),
    db
      .from('ai_credit_events')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('reason', testRun),
  ])
  if (policyAudit.error) throw policyAudit.error
  if (creditAudit.error) throw creditAudit.error
  assert.equal(policyAudit.count, 1)
  assert.equal(creditAudit.count, 1)

  const { data: rate, error: rateError } = await db
    .from('ai_credit_rates')
    .insert({
      provider: 'openai',
      model_pattern: model,
      input_credits_per_million: 1_000,
      output_credits_per_million: 2_000,
    })
    .select('id')
    .single()
  if (rateError) throw rateError
  rateId = rate.id

  const reserve = (key: string, credits: number) =>
    db.rpc('reserve_ai_credits', {
      target_account_id: accountId,
      target_request_key: `${testRun}-${key}`,
      target_purpose: 'foundation_verification',
      target_model: model,
      target_reserved_credits: credits,
      target_metadata: { verification: true, test_run: testRun },
    })

  const first = await reserve('idempotent', 10)
  if (first.error) throw first.error
  const repeated = await reserve('idempotent', 10)
  if (repeated.error) throw repeated.error
  assert.equal(first.data.id, repeated.data.id)

  const firstClaim = await db.rpc('claim_ai_usage_execution', {
    target_usage_id: first.data.id,
  })
  const repeatedClaim = await db.rpc('claim_ai_usage_execution', {
    target_usage_id: first.data.id,
  })
  if (firstClaim.error) throw firstClaim.error
  if (repeatedClaim.error) throw repeatedClaim.error
  assert.equal(firstClaim.data, true)
  assert.equal(repeatedClaim.data, false)

  const finalized = await db.rpc('finalize_ai_usage', {
    target_usage_id: first.data.id,
    target_status: 'succeeded',
    target_charged_credits: 5,
    target_input_tokens: 12,
    target_output_tokens: 7,
    target_metadata: { verified: true },
  })
  if (finalized.error) throw finalized.error
  const finalizedAgain = await db.rpc('finalize_ai_usage', {
    target_usage_id: first.data.id,
    target_status: 'succeeded',
    target_charged_credits: 5,
  })
  if (finalizedAgain.error) throw finalizedAgain.error
  assert.equal(finalized.data.id, finalizedAgain.data.id)
  assert.equal(Number(finalizedAgain.data.charged_credits), 5)

  const concurrent = await Promise.all([
    reserve('concurrent-a', 61),
    reserve('concurrent-b', 61),
  ])
  const successful = concurrent.filter((result) => !result.error)
  const rejected = concurrent.filter((result) => result.error)
  assert.equal(successful.length, 1)
  assert.equal(rejected.length, 1)
  assert.match(rejected[0].error!.message, /Insufficient AI credits/)

  const canceled = await db.rpc('finalize_ai_usage', {
    target_usage_id: successful[0].data.id,
    target_status: 'canceled',
  })
  if (canceled.error) throw canceled.error

  const { data: balance, error: finalBalanceError } = await db
    .from('ai_credit_balances')
    .select('reserved_credits, consumed_credits')
    .eq('account_id', accountId)
    .eq('period_start', periodStart)
    .single()
  if (finalBalanceError) throw finalBalanceError
  assert.equal(Number(balance.reserved_credits), 0)
  assert.equal(Number(balance.consumed_credits), 5)

  console.log(
    JSON.stringify({
      ok: true,
      projectRef: expectedProjectRef,
      idempotentReservation: true,
      exclusiveExecutionClaim: true,
      concurrentOverspendBlocked: true,
      finalizationIdempotent: true,
      policyAuditRecorded: true,
      creditPackageAuditRecorded: true,
      residualReservedCredits: 0,
    }),
  )
} finally {
  await db
    .from('ai_usage_ledger')
    .delete()
    .contains('metadata', { test_run: testRun })
  await db
    .from('ai_credit_events')
    .delete()
    .eq('account_id', accountId)
    .eq('reason', testRun)
  await db
    .from('ai_policy_events')
    .delete()
    .eq('account_id', accountId)
    .eq('reason', testRun)
  if (originalBalance) {
    await db
      .from('ai_credit_balances')
      .update({
        included_credits: originalBalance.included_credits,
        purchased_credits: originalBalance.purchased_credits,
        reserved_credits: originalBalance.reserved_credits,
        consumed_credits: originalBalance.consumed_credits,
      })
      .eq('id', originalBalance.id)
  } else {
    await db
      .from('ai_credit_balances')
      .delete()
      .eq('account_id', accountId)
      .eq('period_start', periodStart)
  }
  if (rateId) await db.from('ai_credit_rates').delete().eq('id', rateId)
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
    .eq('account_id', accountId)
  await db
    .from('account_feature_rollouts')
    .update({
      is_enabled: originalRollout.is_enabled,
      limits: originalRollout.limits,
      updated_by: originalRollout.updated_by,
    })
    .eq('account_id', accountId)
    .eq('feature_key', 'crm_ai')
}
