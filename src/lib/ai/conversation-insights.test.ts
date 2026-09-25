import { describe, expect, it } from 'vitest'

import {
  conversationSourceLastMessageAt,
  hasConversationText,
  parseConversationInsight,
} from './conversation-insights'

describe('conversation insight parsing', () => {
  it('accepts a fenced provider response without trusting extra fields', () => {
    const insight = parseConversationInsight(`\`\`\`json
      {
        "summary": "Cliente quer uma demonstração.",
        "sentiment": "positive",
        "risk_level": "medium",
        "qualification_score": 82.4,
        "extracted_fields": { "empresa": "Acme", "budget": 123 },
        "suggested_next_task": "Agendar demonstração",
        "suggested_stage": "Qualificado"
      }
    \`\`\``)

    expect(insight).toEqual({
      summary: 'Cliente quer uma demonstração.',
      sentiment: 'positive',
      riskLevel: 'medium',
      qualificationScore: 82,
      extractedFields: { empresa: 'Acme' },
      suggestedNextTask: 'Agendar demonstração',
      suggestedStage: 'Qualificado',
    })
  })

  it('fails closed when a summary is absent', () => {
    expect(() => parseConversationInsight('{"sentiment":"positive"}')).toThrow(
      'missing a summary',
    )
  })

  it('normalizes timestamps and recognizes usable conversation text', () => {
    expect(conversationSourceLastMessageAt('2026-09-25T01:00:00-03:00')).toBe(
      '2026-09-25T04:00:00.000Z',
    )
    expect(conversationSourceLastMessageAt('invalid')).toBeNull()
    expect(hasConversationText([{ role: 'user', content: '  oi  ' }])).toBe(true)
    expect(hasConversationText([{ role: 'assistant', content: '   ' }])).toBe(false)
  })
})
