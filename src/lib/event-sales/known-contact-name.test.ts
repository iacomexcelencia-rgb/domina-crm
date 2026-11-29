import { describe, expect, it } from 'vitest';
import { customerFacingReply, decideEventSalesReply, type EventSalesFacts } from './agent';
import { memoryWithKnownContactName } from './memory';
import type { AiConfig, ChatMessage } from '@/lib/ai/types';

const facts: EventSalesFacts = {
  name: 'Sergipe Summit 2027', eventUrl: 'https://example.com', pixUrl: '', cardUrl: '',
  pixPrice: 357, cardPrice: 397, knowledgeText: '', agentBrief: '',
};
const config = { provider: 'groq', model: 'not-called', apiKey: 'not-called' } as AiConfig;

describe('known CRM contact name in Fabi qualification', () => {
  it('skips the name question when an existing contact replies to an invitation', async () => {
    const memory = memoryWithKnownContactName({}, 'MARIA SILVA');
    const messages: ChatMessage[] = [
      { role: 'assistant', content: 'Olá Maria! Aqui é a Fabi. Posso te contar mais sobre o evento?' },
      { role: 'user', content: 'Quero comprar 1 ingresso' },
    ];
    const state = { memory, stage: 'new_lead' as const, firstReply: false };
    const decision = await decideEventSalesReply({ config, facts, messages, state });
    const reply = customerFacingReply(decision, facts, state);
    expect(decision.memory?.name).toBe('MARIA SILVA');
    expect(reply.text).toMatch(/atua como/);
    expect(reply.text).not.toMatch(/prefere ser chamad/);
  });

  it('preserves a preferred name already stated by the customer', () => {
    expect(memoryWithKnownContactName({ name: 'Mari' }, 'MARIA SILVA').name).toBe('Mari');
  });

  it('understands "Nayane mesmo" as the answer to a name question', async () => {
    const messages: ChatMessage[] = [
      { role: 'assistant', content: 'Como você prefere ser chamado(a)?' },
      { role: 'user', content: 'Nayane mesmo' },
    ];
    const state = { memory: {}, stage: 'conversation' as const, firstReply: false };
    const decision = await decideEventSalesReply({ config, facts, messages, state });
    expect(decision.memory?.name).toBe('Nayane');
    expect(customerFacingReply(decision, facts, { ...state, memory: decision.memory ?? {} }).text)
      .toMatch(/atua como/);
  });

  it.each(['5579991189938', '+55••••••38', 'Contato sem nome', 'Não informado'])
    ('does not treat a placeholder as a person name: %s', name => {
      expect(memoryWithKnownContactName({}, name)).toEqual({});
    });
});
