import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { requireAccountFeature } from '@/lib/product-access/server'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/supabase/admin'

function currentPeriodStart(): string {
  return new Date(
    Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
  )
    .toISOString()
    .slice(0, 10)
}

async function snapshot(accountId: string) {
  const admin = supabaseAdmin()
  const [policy, balance] = await Promise.all([
    admin.from('ai_account_policies').select('*').eq('account_id', accountId).single(),
    admin
      .from('ai_credit_balances')
      .select(
        'period_start, period_end, included_credits, purchased_credits, reserved_credits, consumed_credits',
      )
      .eq('account_id', accountId)
      .eq('period_start', currentPeriodStart())
      .maybeSingle(),
  ])
  if (policy.error) throw policy.error
  if (balance.error) throw balance.error

  const included = Number(balance.data?.included_credits ?? policy.data.monthly_included_credits)
  const purchased = Number(balance.data?.purchased_credits ?? 0)
  const reserved = Number(balance.data?.reserved_credits ?? 0)
  const consumed = Number(balance.data?.consumed_credits ?? 0)
  return {
    policy: policy.data,
    credits: {
      included,
      purchased,
      reserved,
      consumed,
      remaining: Math.max(0, included + purchased - reserved - consumed),
      periodStart: balance.data?.period_start ?? currentPeriodStart(),
      periodEnd: balance.data?.period_end ?? null,
    },
    providerReady: process.env.DOMINA_MANAGED_AI_READY === 'true',
  }
}

export async function GET() {
  try {
    const { accountId } = await requireAccountFeature('crm_ai')
    return NextResponse.json(await snapshot(accountId))
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function PATCH(request: Request) {
  try {
    const { accountId, userId } = await requireAccountFeature('crm_ai', 'admin')
    const limit = checkRateLimit(`ai-managed:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null
    if (!body) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

    const booleanKeys = [
      'managed_ai_enabled',
      'allow_fill_empty_fields',
      'allow_create_tasks',
      'allow_update_score',
      'allow_assign_responsible',
    ] as const
    for (const key of booleanKeys) {
      if (body[key] !== undefined && typeof body[key] !== 'boolean') {
        return NextResponse.json({ error: `${key} must be boolean` }, { status: 400 })
      }
    }

    const admin = supabaseAdmin()
    const { data: current, error: currentError } = await admin
      .from('ai_account_policies')
      .select('*')
      .eq('account_id', accountId)
      .single()
    if (currentError) throw currentError

    const enabled = body.managed_ai_enabled ?? current.managed_ai_enabled
    if (enabled && process.env.DOMINA_MANAGED_AI_READY !== 'true') {
      return NextResponse.json(
        { error: 'A IA gerenciada ainda não está pronta neste ambiente.' },
        { status: 409 },
      )
    }

    const { error } = await admin.rpc('set_account_ai_policy', {
      target_account_id: accountId,
      target_managed_ai_enabled: enabled,
      target_monthly_included_credits: current.monthly_included_credits,
      target_spend_alert_percent: current.spend_alert_percent,
      target_allow_fill_empty_fields:
        body.allow_fill_empty_fields ?? current.allow_fill_empty_fields,
      target_allow_create_tasks: body.allow_create_tasks ?? current.allow_create_tasks,
      target_allow_update_score: body.allow_update_score ?? current.allow_update_score,
      target_allow_assign_responsible:
        body.allow_assign_responsible ?? current.allow_assign_responsible,
      actor_user_id: userId,
      change_reason: 'Atualização pelo administrador da empresa',
    })
    if (error) throw error
    return NextResponse.json(await snapshot(accountId))
  } catch (error) {
    return toErrorResponse(error)
  }
}
