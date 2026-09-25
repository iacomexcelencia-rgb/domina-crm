import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/supabase/admin'
import { toErrorResponse } from '@/lib/auth/account'
import { requireAccountFeature } from '@/lib/product-access/server'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

type Params = { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await requireAccountFeature('crm_ai')
    const { id } = await params
    const { data, error } = await supabase
      .from('ai_conversation_insights')
      .select(
        'summary, sentiment, risk_level, qualification_score, extracted_fields, suggested_next_task, suggested_stage, source_last_message_at, model, updated_at',
      )
      .eq('account_id', accountId)
      .eq('conversation_id', id)
      .maybeSingle()
    if (error) throw error
    return NextResponse.json({ insight: data ?? null })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function POST(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireAccountFeature(
      'crm_ai',
      'agent',
    )
    const limit = checkRateLimit(`ai-summary:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const { data: conversation, error: conversationError } = await supabase
      .from('conversations')
      .select('id, last_message_at')
      .eq('account_id', accountId)
      .eq('id', id)
      .maybeSingle()
    if (conversationError) throw conversationError
    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    const admin = supabaseAdmin()
    const { data: policy, error: policyError } = await admin
      .from('ai_account_policies')
      .select('managed_ai_enabled')
      .eq('account_id', accountId)
      .single()
    if (policyError) throw policyError
    if (!policy.managed_ai_enabled) {
      return NextResponse.json(
        { error: 'Managed AI is disabled for this account.' },
        { status: 409 },
      )
    }

    const sourceVersion = conversation.last_message_at ?? 'empty'
    const idempotencyKey = `conversation-summary:${id}:${sourceVersion}`
    const { data: inserted, error: insertError } = await admin
      .from('background_jobs')
      .insert({
        account_id: accountId,
        feature_key: 'crm_ai',
        job_type: 'ai_conversation_summary',
        idempotency_key: idempotencyKey,
        payload: {
          conversation_id: id,
          requested_by: userId,
          source_last_message_at: conversation.last_message_at,
        },
        priority: 50,
      })
      .select('id, status')
      .single()

    if (insertError && insertError.code !== '23505') throw insertError
    if (inserted) {
      return NextResponse.json({ job: inserted, queued: true }, { status: 202 })
    }

    const { data: existing, error: existingError } = await admin
      .from('background_jobs')
      .select('id, status')
      .eq('account_id', accountId)
      .eq('job_type', 'ai_conversation_summary')
      .eq('idempotency_key', idempotencyKey)
      .single()
    if (existingError) throw existingError
    return NextResponse.json({ job: existing, queued: false }, { status: 200 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
