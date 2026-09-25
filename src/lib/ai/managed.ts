import type { SupabaseClient } from '@supabase/supabase-js';

import { aiRequestTimeoutMs, MAX_OUTPUT_TOKENS } from './defaults';
import {
  calculateAiCredits,
  estimateManagedAiReservation,
  loadAiCreditRate,
} from './credits';
import { generateOpenAiTracked } from './providers/openai';
import type { ChatMessage } from './types';
import { AiError } from './types';

interface UsageReservation {
  id: string;
  status: 'reserved' | 'processing' | 'succeeded' | 'failed' | 'canceled';
  reserved_credits: number;
}

export interface ManagedAiRequest {
  db: SupabaseClient;
  accountId: string;
  requestKey: string;
  purpose: string;
  model: string;
  systemPrompt: string;
  messages: ChatMessage[];
  conversationId?: string | null;
  backgroundJobId?: string | null;
  maxOutputTokens?: number;
  metadata?: Record<string, unknown>;
}

export interface ManagedAiResult {
  text: string;
  usageId: string;
  inputTokens: number;
  outputTokens: number;
  chargedCredits: number;
}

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

async function finalize(
  db: SupabaseClient,
  args: {
    usageId: string;
    status: 'succeeded' | 'failed' | 'canceled';
    chargedCredits?: number;
    inputTokens?: number;
    outputTokens?: number;
    audioSeconds?: number;
    errorCode?: string | null;
    metadata?: Record<string, unknown>;
  }
) {
  const { error } = await db.rpc('finalize_ai_usage', {
    target_usage_id: args.usageId,
    target_status: args.status,
    target_charged_credits: args.chargedCredits ?? 0,
    target_input_tokens: args.inputTokens ?? 0,
    target_output_tokens: args.outputTokens ?? 0,
    target_audio_seconds: args.audioSeconds ?? 0,
    target_error_code: args.errorCode ?? null,
    target_metadata: args.metadata ?? {},
  });
  if (error) throw error;
}

async function consumeDurableRateLimit(
  db: SupabaseClient,
  accountId: string,
  operationKey: string
) {
  const { data, error } = await db.rpc('consume_ai_rate_limit', {
    target_account_id: accountId,
    target_operation_key: operationKey,
    target_limit: 60,
    target_window_seconds: 60,
  });
  if (error) throw error;
  if (data !== true) {
    throw new AiError('Managed AI account rate limit exceeded.', {
      code: 'managed_ai_rate_limited',
      status: 429,
    });
  }
}

/**
 * The only managed text-generation entry point. It reserves the maximum
 * possible charge atomically before contacting OpenAI and always settles or
 * releases that reservation. BYOK callers continue using generateReply.
 */
export async function runManagedOpenAi(
  request: ManagedAiRequest
): Promise<ManagedAiResult> {
  const maxOutputTokens = Math.min(
    MAX_OUTPUT_TOKENS,
    Math.max(1, Math.floor(request.maxOutputTokens ?? MAX_OUTPUT_TOKENS))
  );
  const rate = await loadAiCreditRate(request.db, request.model);
  if (!rate) {
    throw new AiError('No active credit rate exists for this AI model.', {
      code: 'ai_rate_not_configured',
      status: 503,
    });
  }

  const reservedCredits = estimateManagedAiReservation({
    systemPrompt: request.systemPrompt,
    messages: request.messages,
    maxOutputTokens,
    rate,
  });
  const { data, error } = await request.db.rpc('reserve_ai_credits', {
    target_account_id: request.accountId,
    target_request_key: request.requestKey,
    target_purpose: request.purpose,
    target_model: request.model,
    target_reserved_credits: reservedCredits,
    target_conversation_id: request.conversationId ?? null,
    target_background_job_id: request.backgroundJobId ?? null,
    target_metadata: { ...(request.metadata ?? {}), rate_id: rate.id },
  });
  if (error) {
    throw new AiError(error.message, {
      code: error.message.includes('Insufficient')
        ? 'insufficient_ai_credits'
        : 'ai_reservation_failed',
      status: error.message.includes('Insufficient') ? 402 : 403,
    });
  }

  const reservation = data as UsageReservation | null;
  if (!reservation || reservation.status !== 'reserved') {
    throw new AiError('This AI request was already finalized.', {
      code: 'ai_request_already_finalized',
      status: 409,
    });
  }

  const { data: claimed, error: claimError } = await request.db.rpc(
    'claim_ai_usage_execution',
    { target_usage_id: reservation.id }
  );
  if (claimError || claimed !== true) {
    throw new AiError('This AI request is already being processed.', {
      code: 'ai_request_already_processing',
      status: 409,
    });
  }

  try {
    await consumeDurableRateLimit(
      request.db,
      request.accountId,
      `text:${request.purpose}`
    );
    const generation = await generateOpenAiTracked({
      apiKey: managedOpenAiKey(),
      model: request.model,
      systemPrompt: request.systemPrompt,
      messages: request.messages,
      timeoutMs: aiRequestTimeoutMs(),
      maxOutputTokens,
    });
    const chargedCredits = calculateAiCredits(
      {
        inputTokens: generation.usage.inputTokens,
        outputTokens: generation.usage.outputTokens,
      },
      rate
    );

    if (chargedCredits > Number(reservation.reserved_credits)) {
      throw new AiError(
        'Provider usage exceeded the reserved credit ceiling.',
        {
          code: 'ai_reservation_invariant_failed',
          status: 502,
        }
      );
    }

    await finalize(request.db, {
      usageId: reservation.id,
      status: 'succeeded',
      chargedCredits,
      inputTokens: generation.usage.inputTokens,
      outputTokens: generation.usage.outputTokens,
    });
    return {
      text: generation.text,
      usageId: reservation.id,
      inputTokens: generation.usage.inputTokens,
      outputTokens: generation.usage.outputTokens,
      chargedCredits,
    };
  } catch (error) {
    const code = error instanceof AiError ? error.code : 'managed_ai_failed';
    try {
      await finalize(request.db, {
        usageId: reservation.id,
        status: 'failed',
        errorCode: code,
      });
    } catch (finalizeError) {
      console.error(
        '[managed-ai] failed to release reservation',
        finalizeError
      );
    }
    throw error;
  }
}
