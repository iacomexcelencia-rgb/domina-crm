import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

type Params = { params: Promise<{ messageId: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await requireAccountFeature('crm_ai');
    const { messageId } = await params;
    const { data, error } = await supabase
      .from('ai_audio_transcriptions')
      .select(
        'status,transcript,language,duration_seconds,model,error_code,updated_at'
      )
      .eq('account_id', accountId)
      .eq('message_id', messageId)
      .maybeSingle();
    if (error) throw error;
    return NextResponse.json({ transcription: data ?? null });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireAccountFeature(
      'crm_ai',
      'agent'
    );
    const limit = checkRateLimit(
      `ai-transcription:${userId}`,
      RATE_LIMITS.aiDraft
    );
    if (!limit.success) return rateLimitResponse(limit);
    const { messageId } = await params;

    const { data: message, error: messageError } = await supabase
      .from('messages')
      .select(
        'id,conversation_id,content_type,media_storage_path,conversation:conversations!inner(account_id,ai_disabled)'
      )
      .eq('id', messageId)
      .eq('conversation.account_id', accountId)
      .maybeSingle();
    if (messageError) throw messageError;
    const conversation = Array.isArray(message?.conversation)
      ? message.conversation[0]
      : message?.conversation;
    if (!message || !conversation || message.content_type !== 'audio') {
      return NextResponse.json(
        { error: 'Audio não encontrado.' },
        { status: 404 }
      );
    }
    if (conversation.ai_disabled || !message.media_storage_path) {
      return NextResponse.json(
        { error: 'Este áudio não está disponível para transcrição.' },
        { status: 409 }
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

    const { data: transcription, error: transcriptionError } = await admin
      .from('ai_audio_transcriptions')
      .upsert(
        {
          account_id: accountId,
          conversation_id: message.conversation_id,
          message_id: messageId,
        },
        { onConflict: 'account_id,message_id', ignoreDuplicates: true }
      )
      .select('id,status')
      .maybeSingle();
    if (transcriptionError) throw transcriptionError;

    const current =
      transcription ??
      (
        await admin
          .from('ai_audio_transcriptions')
          .select('id,status')
          .eq('account_id', accountId)
          .eq('message_id', messageId)
          .single()
      ).data;
    if (!current) throw new Error('Falha ao registrar transcrição');

    const { data: insertedJob, error: jobError } = await admin
      .from('background_jobs')
      .insert({
        account_id: accountId,
        feature_key: 'crm_ai',
        job_type: 'ai_audio_transcription',
        idempotency_key: `audio-transcription:${messageId}`,
        payload: {
          transcription_id: current.id,
          message_id: messageId,
          requested_by: userId,
        },
        priority: 45,
      })
      .select('id,status')
      .maybeSingle();
    if (jobError && jobError.code !== '23505') throw jobError;
    let job = insertedJob;
    let queued = Boolean(insertedJob);
    if (!job) {
      const { data: existingJob, error: existingJobError } = await admin
        .from('background_jobs')
        .select('id,status')
        .eq('account_id', accountId)
        .eq('job_type', 'ai_audio_transcription')
        .eq('idempotency_key', `audio-transcription:${messageId}`)
        .single();
      if (existingJobError) throw existingJobError;
      job = existingJob;
      if (
        existingJob.status === 'failed' ||
        existingJob.status === 'canceled'
      ) {
        const { data: retryJob, error: retryError } = await admin
          .from('background_jobs')
          .insert({
            account_id: accountId,
            feature_key: 'crm_ai',
            job_type: 'ai_audio_transcription',
            idempotency_key: `audio-transcription:${messageId}:retry:${Date.now()}`,
            payload: {
              transcription_id: current.id,
              message_id: messageId,
              requested_by: userId,
            },
            priority: 45,
          })
          .select('id,status')
          .single();
        if (retryError) throw retryError;
        const { error: transcriptionRetryError } = await admin
          .from('ai_audio_transcriptions')
          .update({ status: 'queued', error_code: null })
          .eq('id', current.id);
        if (transcriptionRetryError) throw transcriptionRetryError;
        job = retryJob;
        queued = true;
      }
    }
    return NextResponse.json(
      { transcription: current, job, queued },
      { status: queued ? 202 : 200 }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
