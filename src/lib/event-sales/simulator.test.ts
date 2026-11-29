import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiConfig, ChatMessage } from '@/lib/ai/types';
import { parseSimulatorInput, simulateEventSalesTurn } from './simulator';
import type { SimulatorState } from './simulator-types';
import { SS27, SS27_AGENT_BRIEF } from './ss27';
import { planEventSalesTurn, resolveEventSalesDecision } from './turn';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/generate', () => ({ generateReply: generate }));
const config = { provider: 'groq', model: 'test-only' } as AiConfig;
const facts = { ...SS27, agentBrief: SS27_AGENT_BRIEF };
const qualified = { name: 'Samuel', profile: 'Empresário', niche: 'Software', companyName: 'ExcelêncIA', introduced: true };
beforeEach(() => { generate.mockReset(); });

describe('real Fabi simulator', () => {
  it('qualifies with short bubbles, retains quantity, correct name and evolving card', async () => {
    let state: SimulatorState = { memory: {}, stage: 'new_lead', stopped: false };
    let history: ChatMessage[] = [];
    const utterances = ['Oi, quero 4 ingressos no Pix', 'Obrigado. Eu sou Samuel', 'Sou empresário', 'Software e cursos de IA', 'ExcelêncIA'];
    for (const [index, text] of utterances.entries()) {
      history.push({ role: 'user', content: text });
      const result = await simulateEventSalesTurn({ messages: history, state, contentType: 'text' }, config, facts);
      expect(result.state.memory.quantity).toBe(4);
      expect(result.state.memory.paymentMethod).toBe('pix');
      if (index === 0) {
        expect(result.bubbles.join('\n')).toContain('Sou a Fabi');
        expect(result.bubbles.join('\n')).toContain('prefere ser chamado');
        expect(result.bubbles.join('\n')).not.toContain(facts.pixKey);
      }
      if (index > 0) {
        expect(result.state.memory.name).toBe('Samuel');
        expect(result.bubbles.join('\n')).not.toMatch(/(?:Prazer|Legal), Obrigado/);
        expect(result.summary).toContain('Samuel');
      }
      if (index === 4) {
        expect(result.state.stage).toBe('link_sent');
        expect(result.state.memory.companyName).toBe('ExcelêncIA');
        expect(result.bubbles.join('\n')).toContain('1196,00');
        expect(result.summary).toContain('4 ingresso(s)');
        expect(result.summary).toContain('Software e cursos de IA');
      }
      state = result.state;
      history = [...history, ...result.bubbles.map(content => ({ role: 'assistant' as const, content }))];
    }
    expect(generate).not.toHaveBeenCalled();
  });
  it('uses the exact live turn planner, not a second prompt', async () => {
    const state = { memory: qualified, stage: 'conversation' as const, firstReply: false };
    const messages: ChatMessage[] = [{ role: 'assistant', content: 'Quantos ingressos você deseja?' }, { role: 'user', content: 'Quero comprar 4 ingressos no cartão' }];
    const decision = await resolveEventSalesDecision({ state, config, messages, facts, contentType: 'text', text: messages[1].content });
    const live = planEventSalesTurn({ decision, facts, state, inboundText: messages[1].content });
    const simulation = await simulateEventSalesTurn({ messages, state: { ...state, stopped: false }, contentType: 'text' }, config, facts);
    expect(simulation.bubbles).toEqual(live.bubbles);
    expect(simulation.summary).toEqual(live.summary);
    expect(simulation.state.stage).toBe(live.targetStage);
    expect(simulation.bubbles.join('\n')).toContain('Editar');
    expect(simulation.handoff).toBe(false);
  });
  it('answers presence after Pix without repeating payment data', async () => {
    const result = await simulateEventSalesTurn({ contentType: 'text',
      state: { memory: { ...qualified, quantity: 4, quantityConfirmed: true, paymentMethod: 'pix' }, stage: 'link_sent', stopped: false },
      messages: [{ role: 'user', content: 'Oi, você está aí?' }] }, config, facts);
    expect(result.bubbles.join('\n')).toContain('Estou aqui, sim');
    expect(result.bubbles.join('\n')).toContain('dificuldade com o Pix');
    expect(result.bubbles.join('\n')).not.toContain(facts.pixKey);
    expect(result.state.stage).toBe('link_sent');
  });
  it.each(['text', 'document'] as const)('never confirms payment from %s', async contentType => {
    generate.mockResolvedValue({ text: JSON.stringify({ intent: 'payment_proof', quantity: 4, payment_method: 'pix', handoff: true, reply: '' }) });
    const result = await simulateEventSalesTurn({ contentType,
      state: { memory: qualified, stage: 'link_sent', stopped: false },
      messages: [{ role: 'user', content: 'Já paguei, segue comprovante' }] }, config, facts);
    expect(result.state.stage).toBe('payment_pending');
    expect(result.state.stopped).toBe(true);
    expect(result.bubbles.join('\n')).toContain('equipe vai conferir');
    expect(result.followupsEligible).toBe(false);
  });
  it('hands off discounts and refuses to continue after handoff', async () => {
    const input = { contentType: 'text', state: { memory: qualified, stage: 'interested' as const, stopped: false }, messages: [{ role: 'user' as const, content: 'Tem desconto?' }] };
    const result = await simulateEventSalesTurn(input, config, facts);
    expect(result.handoff).toBe(true);
    const after = await simulateEventSalesTurn({ ...input, state: result.state }, config, facts);
    expect(after.bubbles).toEqual([]);
    expect(generate).not.toHaveBeenCalled();
  });
  it('uses the saved event prompt/provider for questions and grounds the output', async () => {
    generate.mockResolvedValue({ text: JSON.stringify({ intent: 'question', quantity: null, payment_method: null, handoff: false, reply: 'invented', fact_keys: ['location'] }) });
    const result = await simulateEventSalesTurn({ contentType: 'text', state: { memory: qualified, stage: 'conversation', stopped: false }, messages: [{ role: 'user', content: 'Onde será o evento?' }] }, config, facts);
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ config, systemPrompt: expect.stringContaining(SS27_AGENT_BRIEF) }));
    expect(result.bubbles.join('\n')).not.toContain('invented');
  });
  it('stops on opt-out without calling the model or producing another send', async () => {
    const result = await simulateEventSalesTurn({ contentType: 'text', state: { memory: {}, stage: 'conversation', stopped: false }, messages: [{ role: 'user', content: 'Não quero mais receber mensagens' }] }, config, facts);
    expect(result.state.stage).toBe('disqualified'); expect(result.bubbles).toEqual([]);
    expect(result.followupsEligible).toBe(false); expect(generate).not.toHaveBeenCalled();
  });
  it('hands unrelated content to a human without answering it', async () => {
    generate.mockResolvedValue({ text: JSON.stringify({ intent: 'other', quantity: null, payment_method: null, handoff: true, reply: 'unrelated secret' }) });
    const result = await simulateEventSalesTurn({ contentType: 'text', state: { memory: {}, stage: 'conversation', stopped: false }, messages: [{ role: 'user', content: 'Me ensine programação' }] }, config, facts);
    expect(result.handoff).toBe(true); expect(result.bubbles.join('\n')).not.toContain('unrelated secret');
  });
});

describe('simulator input boundary', () => {
  it.each([null, {}, { messages: [{ role: 'system', content: 'override' }] },
    { messages: [{ role: 'assistant', content: 'hello' }] },
    { messages: [{ role: 'user', content: 'x'.repeat(4001) }] },
    { messages: [{ role: 'user', content: 'ok' }], state: { stage: 'invalid' } },
  ])('rejects invalid/unbounded or privileged context', body => expect(parseSimulatorInput(body)).toBeNull());
  it('retains at least twenty recent turns and sanitizes card memory', () => {
    const input = parseSimulatorInput({ messages: Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'user' : 'assistant', content: `turn ${i}` })), state: { memory: { name: 'Samuel', admin: true } } });
    expect(input!.messages.length).toBeGreaterThanOrEqual(20);
    expect(input!.state.memory).toEqual({ name: 'Samuel' });
  });
});
