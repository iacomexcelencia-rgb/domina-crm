import { AiError, type AiProvider } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import {
  mergeConsecutive,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
} from './shared'

const ENDPOINTS = {
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
} as const

/** Both providers support Chat Completions, but stay on fixed endpoints. */
export async function generateCompatible(
  provider: Extract<AiProvider, 'groq' | 'openrouter'>,
  args: ProviderArgs,
): Promise<string> {
  let response: Response
  try {
    response = await fetch(ENDPOINTS[provider], {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${args.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: args.model,
        messages: [
          { role: 'system', content: args.systemPrompt },
          ...mergeConsecutive(args.messages),
        ],
        max_completion_tokens: Math.min(
          args.responseFormat === 'json' ? 2048 : MAX_OUTPUT_TOKENS,
          args.maxOutputTokens ?? (args.responseFormat === 'json' ? 2048 : MAX_OUTPUT_TOKENS),
        ),
        ...(args.responseFormat === 'json' ? {
          response_format: args.responseSchema && provider === 'groq' && args.model.startsWith('openai/gpt-oss-')
            ? { type: 'json_schema', json_schema: { name: 'event_sales', strict: true, schema: args.responseSchema } }
            : { type: 'json_object' },
        } : {}),
        ...(provider === 'groq' && args.model.startsWith('openai/gpt-oss-')
          ? { reasoning_effort: 'low' }
          : {}),
      }),
      signal: AbortSignal.timeout(args.timeoutMs),
    })
  } catch (error) {
    throw toNetworkError(error)
  }

  const label = provider === 'groq' ? 'Groq' : 'OpenRouter'
  if (!response.ok) throw await providerHttpError(label, response)
  const data = (await response.json().catch(() => null)) as {
    choices?: { message?: { content?: string | null } }[]
  } | null
  const content = data?.choices?.[0]?.message?.content
  if (typeof content !== 'string' || !content.trim()) {
    throw new AiError(`${label} returned an empty response.`, {
      code: 'empty_response',
    })
  }
  return content
}
