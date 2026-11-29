import { describe, expect, it } from 'vitest';
import { customerFacingReply, decideEventSalesReply, type EventSalesFacts } from './agent';
import { mergeSalesMemory, type SalesMemory } from './memory';
import type { ChatMessage } from '@/lib/ai/types';
import type { AiConfig } from '@/lib/ai/types';

const facts: EventSalesFacts = {
  name: 'Sergipe Summit 2027', eventUrl: 'https://example.com',
  pixUrl: 'https://pagamento.pagbank.com.br/pix', cardUrl: 'https://pag.ae/82gBnUjwa',
  pixKey: '14260425000144', pixRecipientName: 'LUCENA E SEROA EDUCAÇÃO CORPORATIVA LTDA',
  cardQuantitySelectable: true,
  pixPrice: 357, cardPrice: 397, knowledgeText: '', agentBrief: '',
};
const config = { provider: 'groq', model: 'not-called', apiKey: 'not-called' } as AiConfig;

describe('Fabi lead qualification before checkout', () => {
  it('remembers 1 ticket and Pix without skipping the four short questions', async () => {
    const messages: ChatMessage[] = [];
    let memory: SalesMemory = {};
    const turns = [
      ['Oi, quero comprar 1 ingresso para o Sergipe Summit 2027 no pix.', /prefere ser chamado/],
      ['Samuel', /atua como/],
      ['Sou empresário', /nicho/],
      ['Educação', /nome da sua empresa/],
      ['Fábrica de Mentores', /14260425000144/],
    ] as const;
    for (const [input, nextQuestion] of turns) {
      messages.push({ role: 'user', content: input });
      const decision = await decideEventSalesReply({ config, facts, messages,
        state: { firstReply: messages.length === 1, stage: 'conversation', memory } });
      memory = mergeSalesMemory(memory, decision.memory ?? {});
      const reply = customerFacingReply(decision, facts,
        { firstReply: messages.length === 1, stage: 'conversation', memory }).text;
      expect(reply).toMatch(nextQuestion);
      if (input !== 'Fábrica de Mentores') expect(reply).not.toContain(facts.pixUrl);
      messages.push({ role: 'assistant', content: reply });
    }
    expect(memory).toMatchObject({ quantity: 1, quantityConfirmed: true, paymentMethod: 'pix',
      name: 'Samuel', profile: 'empresário', niche: 'Educação', companyName: 'Fábrica de Mentores' });
  });

  it('preserves a two-ticket request and offers the payment method after qualification', async () => {
    const messages: ChatMessage[] = [];
    let memory: SalesMemory = {};
    const turns = [
      ['Oi, quero 2 ingressos para o Sergipe Summit 2027.', /prefere ser chamado/],
      ['Marina', /atua como/],
      ['Sou designer', /nicho/],
      ['Design', /nome da empresa em que você atua/],
      ['Estúdio Exemplo', /Pix ou no cartão/],
    ] as const;
    for (const [input, nextQuestion] of turns) {
      messages.push({ role: 'user', content: input });
      const decision = await decideEventSalesReply({ config, facts, messages,
        state: { firstReply: messages.length === 1, stage: 'conversation', memory } });
      memory = mergeSalesMemory(memory, decision.memory ?? {});
      const reply = customerFacingReply(decision, facts,
        { firstReply: messages.length === 1, stage: 'conversation', memory });
      expect(reply.text).toMatch(nextQuestion);
      expect(reply.text).not.toContain(facts.pixUrl);
      expect(reply.text).not.toContain(facts.cardUrl);
      if (input !== 'Estúdio Exemplo') expect(reply.handoff).toBe(false);
      else expect(reply.handoff).toBe(false);
      messages.push({ role: 'assistant', content: reply.text });
    }
    expect(memory).toMatchObject({ quantity: 2, quantityConfirmed: true,
      name: 'Marina', profile: 'designer', niche: 'Design', companyName: 'Estúdio Exemplo' });
    messages.push({ role: 'user', content: 'No cartão' });
    const decision = await decideEventSalesReply({ config, facts, messages,
      state: { firstReply: false, stage: 'interested', memory } });
    const reply = customerFacingReply(decision, facts,
      { firstReply: false, stage: 'interested', memory: mergeSalesMemory(memory, decision.memory ?? {}) });
    expect(reply.handoff).toBe(false);
    expect(reply.text).toContain(facts.cardUrl);
    expect(reply.text).toContain('Editar');
  });

  it('continues after a short Pix answer without dropping the qualification', async () => {
    const first: ChatMessage[] = [{ role: 'user', content: 'Oi, quero comprar 1 ingresso.' }];
    const initial = await decideEventSalesReply({ config, facts, messages: first,
      state: { firstReply: true, stage: 'new_lead', memory: {} } });
    const memory = mergeSalesMemory({}, initial.memory ?? {});
    const greeting = customerFacingReply(initial, facts,
      { firstReply: true, stage: 'new_lead', memory });
    expect(greeting.text).toMatch(/Fabi/);
    expect(greeting.text).toMatch(/prefere ser chamado/);
    const messages: ChatMessage[] = [...first,
      { role: 'assistant', content: greeting.text }, { role: 'user', content: 'No pix' }];
    const second = await decideEventSalesReply({ config, facts, messages,
      state: { firstReply: false, stage: 'conversation', memory } });
    const updated = mergeSalesMemory(memory, second.memory ?? {});
    const reply = customerFacingReply(second, facts,
      { firstReply: false, stage: 'conversation', memory: updated });
    expect(updated).toMatchObject({ quantity: 1, quantityConfirmed: true, paymentMethod: 'pix' });
    expect(reply.text).toMatch(/prefere ser chamado/);
    expect(reply.text).not.toContain(facts.pixUrl);
  });

  it('stores the stated name rather than the words "me chamo"', async () => {
    const messages: ChatMessage[] = [
      { role: 'assistant', content: 'Como você prefere ser chamado(a)?' },
      { role: 'user', content: 'Me chamo Samuel' },
    ];
    const decision = await decideEventSalesReply({ config, facts, messages,
      state: { firstReply: false, stage: 'conversation', memory: {} } });
    expect(decision.memory?.name).toBe('Samuel');
    expect(decision.reply).toContain('Samuel');
    expect(decision.reply).not.toContain('Prazer, Me!');
  });

  it('uses Samuel from a polite sentence and treats an event goal as context, not a price question', async () => {
    const messages: ChatMessage[] = [
      { role: 'user', content: 'Oi! Quero saber dos ingressos' },
      { role: 'assistant', content: 'Obrigada pelo contato! Como você prefere ser chamado(a)?' },
      { role: 'user', content: 'Obrigado. Eu sou Samuel' },
    ];
    let memory: SalesMemory = {};
    const name = await decideEventSalesReply({ config, facts, messages,
      state: { firstReply: false, stage: 'conversation', memory } });
    memory = mergeSalesMemory(memory, name.memory ?? {});
    expect(memory.name).toBe('Samuel');
    expect(name.reply).toContain('Prazer, Samuel!');
    expect(name.reply).not.toMatch(/Obrigado[.!]/);

    const profileMessages: ChatMessage[] = [...messages,
      { role: 'assistant', content: name.reply },
      { role: 'user', content: 'Eu sou empresário' },
    ];
    const profile = await decideEventSalesReply({ config, facts, messages: profileMessages,
      state: { firstReply: false, stage: 'conversation', memory } });
    expect(profile.memory?.name).toBe('Samuel');
    expect(profile.memory?.profile).toBe('Eu sou empresário');
    expect(profile.reply).not.toMatch(/conhecer, empres[aá]rio/i);

    messages.push({ role: 'assistant', content: 'O que você mais busca no evento: vendas, gestão, liderança ou novas conexões?' });
    messages.push({ role: 'user', content: 'Quero aprender mais sobre vendas e novas conexões' });
    memory = { ...memory, profile: 'empresário', niche: 'software e IA', companyName: 'ExcelêncIA' };
    const goal = await decideEventSalesReply({ config, facts, messages,
      state: { firstReply: false, stage: 'conversation', memory } });
    expect(goal.memory?.goal).toBe('Quero aprender mais sobre vendas e novas conexões');
    expect(goal.reply).toContain('Samuel');
    expect(goal.reply).toMatch(/Quantos ingressos/);
    expect(goal.reply).toContain('R$ 357,00');
    expect(goal.reply).not.toMatch(/almo[cç]o|esclarece sua d[uú]vida|ficou algum ponto|prefere.*Pix.*cartão/i);
  });
});
