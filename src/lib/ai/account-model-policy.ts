import type { AiConfig, AiProvider } from './types'

const FABRICA_MENTORES_ACCOUNT_ID = '871ea986-9d9b-4d7b-a0f8-da44687a1de3'

/** Account-scoped runtime settings; changing back to Terra removes the override. */
export function accountModelRuntimeOptions(
  accountId: string,
  provider: AiProvider,
  model: string,
): Pick<AiConfig, 'reasoningEffort' | 'usageTag'> {
  if (accountId !== FABRICA_MENTORES_ACCOUNT_ID || provider !== 'openai' || model !== 'gpt-6-luna') return {}
  return { reasoningEffort: 'low', usageTag: 'fabi-luna' }
}
