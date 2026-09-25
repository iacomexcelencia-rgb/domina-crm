import { AiError } from '../types'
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
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw toNetworkError(err)
  }

  if (!res.ok) {
    throw await providerHttpError('OpenAI', res)
  }

  const data = (await res.json().catch(() => null)) as OpenAiResponse | null
  const text = data?.choices?.[0]?.message?.content
  if (!text || typeof text !== 'string' || !text.trim()) {
    throw new AiError('OpenAI returned an empty response.', {
      code: 'empty_response',
    })
  }
  const inputTokens = Math.max(0, Math.floor(data.usage?.prompt_tokens ?? 0))
  const outputTokens = Math.max(0, Math.floor(data.usage?.completion_tokens ?? 0))
  const totalTokens = Math.max(
    inputTokens + outputTokens,
    Math.floor(data.usage?.total_tokens ?? 0),
  )

  return {
    text,
    usage: { inputTokens, outputTokens, totalTokens },
  }
}
