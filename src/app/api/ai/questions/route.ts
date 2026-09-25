import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function GET() {
  try {
    const { supabase, accountId, userId } =
      await requireAccountFeature('crm_ai');
    const { data, error } = await supabase
      .from('ai_crm_questions')
      .select(
        'id,question,answer,status,model,error_code,created_at,updated_at'
      )
      .eq('account_id', accountId)
      .eq('requested_by', userId)
      .order('created_at', { ascending: false })
      .limit(10);
    if (error) throw error;
    return NextResponse.json({ questions: data ?? [] });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireAccountFeature(
      'crm_ai',
      'agent'
    );
    const limit = checkRateLimit(
      `ai-crm-question:${userId}`,
      RATE_LIMITS.aiDraft
    );
    if (!limit.success) return rateLimitResponse(limit);
    const body = (await request.json().catch(() => null)) as {
      question?: unknown;
    } | null;
    const question =
      typeof body?.question === 'string' ? body.question.trim() : '';
    if (!question || question.length > 2000) {
      return NextResponse.json(
        { error: 'A pergunta deve ter entre 1 e 2.000 caracteres.' },
        { status: 400 }
      );
    }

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

    const { data: saved, error: saveError } = await admin
      .from('ai_crm_questions')
      .insert({ account_id: accountId, requested_by: userId, question })
      .select('id,question,status,created_at')
      .single();
    if (saveError) throw saveError;
    const { data: job, error: jobError } = await admin
      .from('background_jobs')
      .insert({
        account_id: accountId,
        feature_key: 'crm_ai',
        job_type: 'ai_crm_question',
        idempotency_key: `crm-question:${saved.id}`,
        payload: { question_id: saved.id, requested_by: userId },
        priority: 55,
      })
      .select('id,status')
      .single();
    if (jobError) throw jobError;
    return NextResponse.json({ question: saved, job }, { status: 202 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
