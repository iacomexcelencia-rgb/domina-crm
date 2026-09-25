import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requirePlatformAdmin } from '@/lib/auth/platform-admin'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

type Params = { params: Promise<{ id: string }> }

async function loadSnapshot(
  admin: Awaited<ReturnType<typeof requirePlatformAdmin>>['admin'],
  accountId: string,
) {
  const periodStart = new Date(
    Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
  )
    .toISOString()
    .slice(0, 10)
  const [policy, balance, usage, policyEvents, creditEvents] = await Promise.all([
    admin.from('ai_account_policies').select('*').eq('account_id', accountId).single(),
    admin
      .from('ai_credit_balances')
      .select('*')
      .eq('account_id', accountId)
      .eq('period_start', periodStart)
      .maybeSingle(),
    admin
      .from('ai_usage_ledger')
      .select(
        'id, purpose, model, status, reserved_credits, charged_credits, input_tokens, output_tokens, audio_seconds, error_code, created_at, finalized_at',
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(50),
    admin
      .from('ai_policy_events')
      .select('id, actor_user_id, previous_value, new_value, reason, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(30),
    admin
      .from('ai_credit_events')
      .select('id, actor_user_id, event_type, credit_delta, reason, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(30),
  ])

  const error =
    policy.error || balance.error || usage.error || policyEvents.error || creditEvents.error
  if (error) throw error
  return {
    policy: policy.data,
    balance: balance.data,
    usage: usage.data ?? [],
    policyEvents: policyEvents.data ?? [],
    creditEvents: creditEvents.data ?? [],
    providerReady: process.env.DOMINA_MANAGED_AI_READY === 'true',
  }
}

export async function GET(_request: Request, { params }: Params) {
  try {
    const { id } = await params
    const { user, admin } = await requirePlatformAdmin()
    const limit = checkRateLimit(
      `platform:ai:read:${user.id}`,
      RATE_LIMITS.platformRead,
    )
    if (!limit.success) return rateLimitResponse(limit)
    return NextResponse.json(await loadSnapshot(admin, id))
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { id } = await params
    const { user, admin } = await requirePlatformAdmin()
    const limit = checkRateLimit(
      `platform:ai:update:${user.id}`,
      RATE_LIMITS.adminAction,
    )
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as {
      policy?: Record<string, unknown>
      packageCredits?: unknown
      reason?: unknown
    } | null
    if (!body || (!body.policy && body.packageCredits === undefined)) {
      return NextResponse.json({ error: 'Policy or credit package is required' }, { status: 400 })
    }

    const reason =
      typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : null
    const { data: current, error: currentError } = await admin
      .from('ai_account_policies')
      .select('*')
      .eq('account_id', id)
      .single()
    if (currentError) throw currentError

    if (body.policy) {
      const booleanKeys = [
        'managed_ai_enabled',
        'allow_fill_empty_fields',
        'allow_create_tasks',
        'allow_update_score',
        'allow_assign_responsible',
      ] as const
      for (const key of booleanKeys) {
        if (body.policy[key] !== undefined && typeof body.policy[key] !== 'boolean') {
          return NextResponse.json({ error: `${key} must be boolean` }, { status: 400 })
        }
      }

      const monthly = Number(
        body.policy.monthly_included_credits ?? current.monthly_included_credits,
      )
      const alert = Number(body.policy.spend_alert_percent ?? current.spend_alert_percent)
      if (!Number.isSafeInteger(monthly) || monthly < 0 || monthly > 1_000_000_000) {
        return NextResponse.json({ error: 'Invalid monthly credit allowance' }, { status: 400 })
      }
      if (!Number.isInteger(alert) || alert < 1 || alert > 100) {
        return NextResponse.json({ error: 'Invalid spend alert percent' }, { status: 400 })
      }

      const managedEnabled =
        body.policy.managed_ai_enabled ?? current.managed_ai_enabled
      if (managedEnabled && process.env.DOMINA_MANAGED_AI_READY !== 'true') {
        return NextResponse.json(
          { error: 'Managed OpenAI provider is not marked ready on the server.' },
          { status: 409 },
        )
      }

      const { error } = await admin.rpc('set_account_ai_policy', {
        target_account_id: id,
        target_managed_ai_enabled: managedEnabled,
        target_monthly_included_credits: monthly,
        target_spend_alert_percent: alert,
        target_allow_fill_empty_fields:
          body.policy.allow_fill_empty_fields ?? current.allow_fill_empty_fields,
        target_allow_create_tasks:
          body.policy.allow_create_tasks ?? current.allow_create_tasks,
        target_allow_update_score:
          body.policy.allow_update_score ?? current.allow_update_score,
        target_allow_assign_responsible:
          body.policy.allow_assign_responsible ?? current.allow_assign_responsible,
        actor_user_id: user.id,
        change_reason: reason,
      })
      if (error) throw error
    }

    if (body.packageCredits !== undefined) {
      const credits = Number(body.packageCredits)
      if (!Number.isSafeInteger(credits) || credits <= 0 || credits > 1_000_000_000) {
        return NextResponse.json({ error: 'Invalid credit package' }, { status: 400 })
      }
      const { error } = await admin.rpc('grant_ai_credit_package', {
        target_account_id: id,
        target_credits: credits,
        actor_user_id: user.id,
        change_reason: reason,
      })
      if (error) throw error
    }

    return NextResponse.json(await loadSnapshot(admin, id))
  } catch (error) {
    return toErrorResponse(error)
  }
}
