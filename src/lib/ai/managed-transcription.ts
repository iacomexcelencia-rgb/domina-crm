import type { SupabaseClient } from '@supabase/supabase-js';

import { calculateAiCredits, loadAiCreditRate } from './credits';
import { transcribeOpenAiAudio } from './providers/openai-transcription';
import { AiError } from './types';

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MAX_AUDIO_SECONDS = 2 * 60 * 60;
const MAX_TRANSCRIPT_TOKENS = 16_000;

function managedOpenAiKey(): string {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) {
    throw new AiError('Managed OpenAI is not configured on the server.', {
      code: 'managed_ai_not_configured',
      status: 503,
    });
  }
  return key;
}

export async function runManagedTranscription(args: {
  db: SupabaseClient;
  accountId: string;
  requestKey: string;
  model: string;
  audio: Blob;
  filename: string;
  durationHintSeconds?: number | null;
  conversationId: string;
  backgroundJobId: string;
}) {
  if (args.audio.size <= 0 || args.audio.size > MAX_AUDIO_BYTES) {
    throw new AiError('Audio must be between 1 byte and 25 MB.', {
      code: 'invalid_audio_size',
      status: 422,
    });
  }

  const rate = await loadAiCreditRate(args.db, args.model);
  if (!rate) {
    throw new AiError(
      'No active credit rate exists for this transcription model.',
      {
        code: 'ai_rate_not_configured',
        status: 503,
      }
    );
  }
  const durationCeiling = Math.min(
    MAX_AUDIO_SECONDS,
    Math.max(60, Math.ceil(args.durationHintSeconds ?? MAX_AUDIO_SECONDS))
  );
  const reservedCredits = calculateAiCredits(
    {
      inputTokens: 0,
      outputTokens: MAX_TRANSCRIPT_TOKENS,
      audioSeconds: durationCeiling,
    },
    rate
  );

  const { data: reservation, error: reserveError } = await args.db.rpc(
    'reserve_ai_credits',
    {
      target_account_id: args.accountId,
      target_request_key: args.requestKey,
      target_purpose: 'audio_transcription',
      target_model: args.model,
      target_reserved_credits: reservedCredits,
      target_conversation_id: args.conversationId,
      target_background_job_id: args.backgroundJobId,
      target_metadata: { rate_id: rate.id, duration_ceiling: durationCeiling },
    }
  );
  if (reserveError) {
    throw new AiError(reserveError.message, {
      code: reserveError.message.includes('Insufficient')
        ? 'insufficient_ai_credits'
        : 'ai_reservation_failed',
      status: reserveError.message.includes('Insufficient') ? 402 : 403,
    });
  }
  if (!reservation || reservation.status !== 'reserved') {
    throw new AiError('This transcription request was already finalized.', {
      code: 'ai_request_already_finalized',
      status: 409,
    });
  }

  const { data: claimed, error: claimError } = await args.db.rpc(
    'claim_ai_usage_execution',
    { target_usage_id: reservation.id }
  );
  if (claimError || claimed !== true) {
    throw new AiError('This transcription is already being processed.', {
      code: 'ai_request_already_processing',
      status: 409,
    });
  }

  try {
    const { data: withinLimit, error: limitError } = await args.db.rpc(
      'consume_ai_rate_limit',
      {
        target_account_id: args.accountId,
        target_operation_key: 'audio:transcription',
        target_limit: 20,
        target_window_seconds: 60,
      }
    );
    if (limitError) throw limitError;
    if (withinLimit !== true) {
      throw new AiError('Managed transcription rate limit exceeded.', {
        code: 'managed_ai_rate_limited',
        status: 429,
      });
    }

    const result = await transcribeOpenAiAudio({
      apiKey: managedOpenAiKey(),
      model: args.model,
      audio: args.audio,
      filename: args.filename,
      timeoutMs: 120_000,
    });
    const audioSeconds =
      result.durationSeconds ?? args.durationHintSeconds ?? durationCeiling;
    const chargedCredits = calculateAiCredits(
      {
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        audioSeconds,
      },
      rate
    );
    if (chargedCredits > Number(reservation.reserved_credits)) {
      throw new AiError('Transcription exceeded its reserved credit ceiling.', {
        code: 'ai_reservation_invariant_failed',
        status: 502,
      });
    }
    const { error: finalizeError } = await args.db.rpc('finalize_ai_usage', {
      target_usage_id: reservation.id,
      target_status: 'succeeded',
      target_charged_credits: chargedCredits,
      target_input_tokens: result.inputTokens,
      target_output_tokens: result.outputTokens,
      target_audio_seconds: audioSeconds,
      target_error_code: null,
      target_metadata: {},
    });
    if (finalizeError) throw finalizeError;
    return {
      ...result,
      audioSeconds,
      chargedCredits,
      usageId: reservation.id as string,
    };
  } catch (error) {
    await args.db.rpc('finalize_ai_usage', {
      target_usage_id: reservation.id,
      target_status: 'failed',
      target_charged_credits: 0,
      target_input_tokens: 0,
      target_output_tokens: 0,
      target_audio_seconds: 0,
      target_error_code:
        error instanceof AiError ? error.code : 'transcription_failed',
      target_metadata: {},
    });
    throw error;
  }
}
