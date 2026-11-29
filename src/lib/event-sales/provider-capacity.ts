import type { SupabaseClient } from '@supabase/supabase-js';
import { AiError } from '@/lib/ai/types';

export const RATE_LIMIT_MARKER = 'provider_rate_limited';
export function isProviderRateLimit(error: unknown): error is AiError {
  return error instanceof AiError && error.code === 'rate_limited';
}

export function inboundRetryPolicy(error: unknown, job: {
  attempts: number; max_attempts: number; created_at?: string;
}, now = Date.now()) {
  const rateLimited = isProviderRateLimit(error);
  const createdAt = Date.parse(job.created_at ?? '');
  const rateGrace = rateLimited && Number.isFinite(createdAt) && now - createdAt < 15 * 60_000;
  const attempts = rateGrace ? Math.max(0, job.attempts - 1) : job.attempts;
  const backoff = Math.min(120_000, 15_000 * 2 ** Math.max(0, job.attempts - 1));
  const delayMs = rateLimited ? Math.max(60_000, backoff, error.retryAfterMs ?? 60_000) : backoff;
  return { attempts, terminal: attempts >= job.max_attempts, delayMs,
    reason: rateLimited ? RATE_LIMIT_MARKER : (error instanceof Error ? error.message : String(error)).slice(0, 1000) };
}

/** Existing durable queue timestamps share the cooldown across HTTP instances.
 * A concurrent request already in flight may finish; no global JS lock is implied. */
export async function providerCoolingDown(db: SupabaseClient, accountId: string, now = new Date()): Promise<boolean> {
  const [inbound, followup] = await Promise.all([
    db.from('event_sales_inbound_jobs').select('id').eq('account_id', accountId)
      .eq('status', 'queued').eq('last_error', RATE_LIMIT_MARKER).gt('available_at', now.toISOString()).limit(1),
    db.from('event_sales_followups').select('id').eq('account_id', accountId)
      .eq('status', 'pending').eq('error_message', RATE_LIMIT_MARKER).gt('due_at', now.toISOString()).limit(1),
  ]);
  if (inbound.error || followup.error) throw inbound.error ?? followup.error;
  return Boolean(inbound.data?.length || followup.data?.length);
}
