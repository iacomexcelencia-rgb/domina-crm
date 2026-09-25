import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

export async function GET() {
  try {
    const { supabase, accountId } = await requireAccountFeature(
      'crm_ai',
      'admin'
    );
    const { data, error } = await supabase
      .from('ai_manager_daily_summaries')
      .select(
        'id,summary_date,status,summary,metrics,model,error_code,updated_at'
      )
      .eq('account_id', accountId)
      .order('summary_date', { ascending: false })
      .limit(7);
    if (error) throw error;
    return NextResponse.json({ summaries: data ?? [] });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST() {
  try {
    const { accountId, userId } = await requireAccountFeature(
      'crm_ai',
      'admin'
    );
    const limit = checkRateLimit(
      `ai-manager-summary:${userId}`,
      RATE_LIMITS.aiDraft
    );
    if (!limit.success) return rateLimitResponse(limit);
    const admin = supabaseAdmin();
    const { data: policy, error: policyError } = await admin
      .from('ai_account_policies')
      .select('managed_ai_enabled')
      .eq('account_id', accountId)
      .single();
    if (policyError) throw policyError;
    if (!policy.managed_ai_enabled) {
      return NextResponse.json(
        { error: 'A IA gerenciada está desligada para esta empresa.' },
        { status: 409 }
      );
    }

    const { data: summary, error: summaryError } = await admin
      .from('ai_manager_daily_summaries')
      .upsert(
        { account_id: accountId, summary_date: todayUtc() },
        { onConflict: 'account_id,summary_date', ignoreDuplicates: true }
      )
      .select('id,status,summary_date')
      .maybeSingle();
    if (summaryError) throw summaryError;
    const current =
      summary ??
      (
        await admin
          .from('ai_manager_daily_summaries')
          .select('id,status,summary_date')
          .eq('account_id', accountId)
          .eq('summary_date', todayUtc())
          .single()
      ).data;
    if (!current) throw new Error('Falha ao registrar resumo diário');

    const { data: job, error: jobError } = await admin
      .from('background_jobs')
      .insert({
        account_id: accountId,
        feature_key: 'crm_ai',
        job_type: 'ai_manager_daily_summary',
        idempotency_key: `daily-summary:${current.summary_date}`,
        payload: {
          summary_id: current.id,
          summary_date: current.summary_date,
          requested_by: userId,
        },
        priority: 70,
      })
      .select('id,status')
      .maybeSingle();
    if (jobError && jobError.code !== '23505') throw jobError;
    return NextResponse.json(
      { summary: current, job: job ?? null, queued: Boolean(job) },
      { status: job ? 202 : 200 }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
