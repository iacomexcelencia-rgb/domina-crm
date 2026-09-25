import type { SupabaseClient } from '@supabase/supabase-js'

import type { ChatMessage } from './types'

export interface AiCreditRate {
  id: string
  provider: 'openai'
  modelPattern: string
  inputCreditsPerMillion: number
  outputCreditsPerMillion: number
  audioCreditsPerMinute: number
}

export interface AiTokenUsage {
  inputTokens: number
  outputTokens: number
  audioSeconds?: number
}

interface AiCreditRateRow {
  id: string
  provider: string
  model_pattern: string
  input_credits_per_million: number | string
  output_credits_per_million: number | string
  audio_credits_per_minute: number | string
  effective_from: string
  effective_until: string | null
}

function finiteNonNegative(value: number | string): number | null {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

function matchesModel(pattern: string, model: string): boolean {
  if (!pattern.includes('%')) return pattern === model
  const escaped = pattern
    .split('%')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${escaped}$`).test(model)
}

export async function loadAiCreditRate(
  db: SupabaseClient,
  model: string,
  now = new Date(),
): Promise<AiCreditRate | null> {
  const { data, error } = await db
    .from('ai_credit_rates')
    .select(
      'id, provider, model_pattern, input_credits_per_million, output_credits_per_million, audio_credits_per_minute, effective_from, effective_until',
    )
    .eq('provider', 'openai')
    .eq('is_active', true)
    .lte('effective_from', now.toISOString())
    .order('effective_from', { ascending: false })

  if (error) throw error

  const row = ((data ?? []) as AiCreditRateRow[]).find(
    (candidate) =>
      (!candidate.effective_until || new Date(candidate.effective_until) > now) &&
      matchesModel(candidate.model_pattern, model),
  )
  if (!row) return null

  const input = finiteNonNegative(row.input_credits_per_million)
  const output = finiteNonNegative(row.output_credits_per_million)
  const audio = finiteNonNegative(row.audio_credits_per_minute)
  if (input === null || output === null || audio === null) return null

  return {
    id: row.id,
    provider: 'openai',
    modelPattern: row.model_pattern,
    inputCreditsPerMillion: input,
    outputCreditsPerMillion: output,
    audioCreditsPerMinute: audio,
  }
}

export function calculateAiCredits(
  usage: AiTokenUsage,
  rate: AiCreditRate,
): number {
  const input = Math.max(0, Math.floor(usage.inputTokens))
  const output = Math.max(0, Math.floor(usage.outputTokens))
  const audioSeconds = Math.max(0, usage.audioSeconds ?? 0)
  const raw =
    (input * rate.inputCreditsPerMillion) / 1_000_000 +
    (output * rate.outputCreditsPerMillion) / 1_000_000 +
    (audioSeconds * rate.audioCreditsPerMinute) / 60
  return Math.max(1, Math.ceil(raw))
}

/**
 * UTF-8 bytes are a deliberately conservative token ceiling for text input.
 * The provider also enforces maxOutputTokens, so reserving from both values
 * before the request keeps the account balance fail-closed.
 */
export function estimateManagedAiReservation(args: {
  systemPrompt: string
  messages: ChatMessage[]
  maxOutputTokens: number
  rate: AiCreditRate
}): number {
  const input = [args.systemPrompt, ...args.messages.map((message) => message.content)]
    .reduce((total, value) => total + new TextEncoder().encode(value).length, 0)
  return calculateAiCredits(
    {
      inputTokens: input,
      outputTokens: Math.max(1, Math.floor(args.maxOutputTokens)),
    },
    args.rate,
  )
}
