import { AiError } from '../types'
import { randomUUID } from 'node:crypto'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import {
  mergeConsecutive,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
} from './shared'

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'

interface OpenAiResponse {
  choices?: { message?: { content?: string } }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
    prompt_tokens_details?: { cached_tokens?: number }
    completion_tokens_details?: { reasoning_tokens?: number }
  }
}

export interface OpenAiGeneration {
  text: string
  usage: {
    inputTokens: number
    outputTokens: number
    totalTokens: number
  }
}

/**
 * Call OpenAI's Chat Completions endpoint with the caller's own key.
 * Returns the raw assistant text (handoff parsing happens in
 * `generateReply`).
 */
export async function generateOpenAi(args: ProviderArgs): Promise<string> {
  return (await generateOpenAiTracked(args)).text
}

/**
 * Managed-AI variant that keeps the provider token counters needed by the
 * credit ledger. The BYOK surface above intentionally stays unchanged.
 */
export async function generateOpenAiTracked(
  args: ProviderArgs,
): Promise<OpenAiGeneration> {
  const {
    apiKey,
    model,
    systemPrompt,
    messages,
    timeoutMs,
    maxOutputTokens = MAX_OUTPUT_TOKENS,
  } = args

  const startedAt = Date.now()
  const recordUsage = (fields: Record<string, string | number>) => {
    if (args.usageTag !== 'fabi-luna' || model !== 'gpt-6-luna') return
    console.info('[fabi-model-usage]', {
      eventId: randomUUID(), tag: args.usageTag, model,
      reasoningEffort: args.reasoningEffort ?? 'default',
      at: new Date().toISOString(), elapsedMs: Date.now() - startedAt,
      ...fields,
    })
  }

  let res: Response
  try {
    res = await fetch(OPENAI_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          ...mergeConsecutive(messages),
        ],
        max_completion_tokens: Math.min(MAX_OUTPUT_TOKENS, maxOutputTokens),
        ...(args.reasoningEffort ? { reasoning_effort: args.reasoningEffort } : {}),
        ...(args.responseFormat === 'json' ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    recordUsage({ outcome: 'network_error' })
    throw toNetworkError(err)
  }

  if (!res.ok) {
    recordUsage({ outcome: 'http_error', httpStatus: res.status })
    throw await providerHttpError('OpenAI', res)
  }

  const data = (await res.json().catch(() => null)) as OpenAiResponse | null
  const text = data?.choices?.[0]?.message?.content
  const inputTokens = Math.max(0, Math.floor(data?.usage?.prompt_tokens ?? 0))
  const outputTokens = Math.max(0, Math.floor(data?.usage?.completion_tokens ?? 0))
  const totalTokens = Math.max(
    inputTokens + outputTokens,
    Math.floor(data?.usage?.total_tokens ?? 0),
  )
  recordUsage({
    outcome: typeof text === 'string' && text.trim() ? 'generated' : 'empty_response',
    httpStatus: res.status, inputTokens, outputTokens, totalTokens,
    cachedInputTokens: Math.max(0, Math.floor(data?.usage?.prompt_tokens_details?.cached_tokens ?? 0)),
    reasoningTokens: Math.max(0, Math.floor(data?.usage?.completion_tokens_details?.reasoning_tokens ?? 0)),
  })
  if (!text || typeof text !== 'string' || !text.trim()) {
    throw new AiError('OpenAI returned an empty response.', { code: 'empty_response' })
  }

  return {
    text,
    usage: { inputTokens, outputTokens, totalTokens },
  }
}
