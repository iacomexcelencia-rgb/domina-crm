import { describe, expect, it } from 'vitest'

import {
  calculateAiCredits,
  estimateManagedAiReservation,
  type AiCreditRate,
} from './credits'

const RATE: AiCreditRate = {
  id: 'rate-1',
  provider: 'openai',
  modelPattern: 'gpt-test',
  inputCreditsPerMillion: 1_000,
  outputCreditsPerMillion: 2_000,
  audioCreditsPerMinute: 60,
}

describe('managed AI credit accounting', () => {
  it('rounds every non-empty provider use up to a whole credit', () => {
    expect(
      calculateAiCredits({ inputTokens: 1, outputTokens: 0 }, RATE),
    ).toBe(1)
  })

  it('prices input, output, and audio independently', () => {
    expect(
      calculateAiCredits(
        { inputTokens: 1_000_000, outputTokens: 500_000, audioSeconds: 30 },
        RATE,
      ),
    ).toBe(2_030)
  })

  it('reserves against a conservative UTF-8 input ceiling and max output', () => {
    const reserved = estimateManagedAiReservation({
      systemPrompt: 'system',
      messages: [{ role: 'user', content: 'Olá 👋' }],
      maxOutputTokens: 1_024,
      rate: RATE,
    })
    const actual = calculateAiCredits(
      { inputTokens: 4, outputTokens: 512 },
      RATE,
    )

    expect(reserved).toBeGreaterThanOrEqual(actual)
  })
})
