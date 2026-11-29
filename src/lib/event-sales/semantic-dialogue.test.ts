import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiConfig, ChatMessage } from '@/lib/ai/types';
import { generateReply } from '@/lib/ai/generate';
import { applySemanticDialoguePlan, decideSemanticDialogue, type DialoguePlan } from './semantic-dialogue';
import { planEventSalesTurn, resolveEventSalesDecision } from './turn';
import { SS27, SS27_AGENT_BRIEF } from './ss27';
import type { SalesConversationState } from './agent';

vi.mock('@/lib/ai/generate', () => ({ generateReply: vi.fn() }));
const generate = vi.mocked(generateReply);
const facts = { ...SS27, knowledgeText: SS27.knowledgeText, agentBrief: SS27_AGENT_BRIEF,
  cardQuantitySelectable: true };
const config = { provider: 'openai', model: 'test', apiKey: 'test' } as AiConfig;
const state: SalesConversationState = { stage: 'conversation', firstReply: false,
  memory: { name: 'Andrea', introduced: true, eventOverviewShared: true } };
const plan = (changes: Partial<DialoguePlan> & { opening?: string; question?: string } = {}): DialoguePlan => {
  const { opening = 'Entendi, Andrea.', question = '', ...fields } = changes;
  return {
  input_kind: 'customer',
  intent: 'interested', reply: [opening, question].filter(Boolean).join('\n\n'), next_step: 'none',
  information: 'none', fact_keys: [], handoff_reason: 'none', memory: {}, name_correction: false,
  company_not_applicable: false, quantity: null, payment_method: null, evidence: [], ...fields,
}; };
const user = (content: string): ChatMessage => ({ role: 'user', content });
const replyWith = (p: DialoguePlan) => generate.mockResolvedValueOnce({ text: JSON.stringify(p), handoff: false });
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

describe('semantic conversation contract (no customer keyword matching)', () => {
  it('keeps a semantic automatic notice silent without changing the card or scheduling', async () => {
    vi.stubEnv('FABI_DIALOGUE_ENGINE', 'semantic');
    replyWith(plan({ input_kind: 'automatic_notice', intent: 'greeting', reply: '' }));
    const decision = await resolveEventSalesDecision({ config, facts, state,
      messages: [user('Você entrou em contato com nosso setor financeiro. Em instantes retornaremos o atendimento.')],
      contentType: 'text', text: 'Você entrou em contato com nosso setor financeiro. Em instantes retornaremos o atendimento.' });
    const result = planEventSalesTurn({ decision, facts, state, inboundText: 'Aviso automático' });
    expect(result.bubbles).toEqual([]);
    expect(result.outgoing).toEqual({ text: '', handoff: false });
    expect(result.memory).toEqual(state.memory);
    expect(result.targetStage).toBeNull();
    expect(result.sendCreative).toBe(false);
    expect(result.scheduleFollowups).toBe(false);
    expect(result.transition.suppressOutreach).toBe(false);
  });

  it('rejects automatic-notice plans that smuggle in a lead choice or reply', () => {
    for (const change of [{ reply: 'Obrigada!' }, { memory: { goal: 'vendas' } }, { quantity: 2 }]) {
      expect(() => applySemanticDialoguePlan(plan({ input_kind: 'automatic_notice', intent: 'greeting', reply: '', ...change }),
        { facts, state, messages: [user('Aviso de atendimento')] })).toThrow('Aviso automático');
    }
  });

  it('uses the model decision for consent after a human price question', async () => {
    vi.stubEnv('FABI_DIALOGUE_ENGINE', 'semantic');
    replyWith(plan({ intent: 'question', information: 'specific', fact_keys: ['price'],
      opening: 'O ingresso está R$ 299,00 no Pix ou R$ 397,00 no cartão.',
      next_step: 'quantity', question: 'Quantos ingressos você gostaria?' }));
    const messages: ChatMessage[] = [{ role: 'assistant', content: 'Gostaria de saber os valores dos ingressos?',
      ...{ source: 'human', occurredAt: '2026-10-28T14:18:01Z' } }, user('Isso seria ótimo, agradeço muito')];
    const decision = await resolveEventSalesDecision({ config, facts, state, messages, contentType: 'text', text: messages[1].content });
    const result = planEventSalesTurn({ decision, facts, state, inboundText: messages[1].content });
    expect(result.outgoing.handoff).toBe(false);
    expect(result.outgoing.text).toContain('299,00');
    expect(result.memory.quantityConfirmed).not.toBe(true);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0][0].messages[0].content).toContain('atendente humano');
    for (const [call] of generate.mock.calls) expect(call.systemPrompt).toMatch(/json/i);
  });

  it('preserves every interest and never calls the old single-keyword composer', async () => {
    vi.stubEnv('FABI_DIALOGUE_ENGINE', 'semantic');
    const content = 'Vendas, liderança e conexões';
    replyWith(plan({ opening: 'Vendas, liderança e conexões: entendi o que você busca.',
      question: 'Em que área você atua?', next_step: 'niche', memory: { goal: content },
      evidence: [{ field: 'goal', message_index: 1, quote: content }] }));
    const decision = await resolveEventSalesDecision({ config, facts, state,
      messages: [{ role: 'assistant', content: 'O que te interessa?' }, user(content)], contentType: 'text', text: content });
    const result = planEventSalesTurn({ decision, facts, state, inboundText: content });
    expect(result.memory.goal).toBe(content);
    expect(result.outgoing.text).toContain('Vendas, liderança e conexões');
  });

  it('accepts a stated sector with source quotation instead of deleting a semantic extraction', () => {
    const content = 'Estou finalizando minha trajetória como supervisoria de DP, e vou iniciar como corretora de imóveis';
    const result = applySemanticDialoguePlan(plan({ memory: { niche: 'setor imobiliário' },
      evidence: [{ field: 'niche', message_index: 99, quote: content }],
      next_step: 'company', question: 'Vai atuar por conta própria ou em uma empresa?' }), { facts, state, messages: [user(content)] });
    expect(result.memory?.niche).toBe(content);
    expect(result.reply).not.toContain('Em que ramo');
  });

  it('rejects asking a field that was just recorded', () => {
    expect(() => applySemanticDialoguePlan(plan({ memory: { niche: 'saúde' },
      evidence: [{ field: 'niche', message_index: 0, quote: 'saúde' }], next_step: 'niche',
      question: 'Em que ramo você atua?' }), { facts, state, messages: [user('saúde')] })).toThrow('já foi respondida');
  });

  it('keeps the known personal name when a company answer is misidentified', () => {
    const result = applySemanticDialoguePlan(plan({ memory: { name: 'a empresa' },
      evidence: [{ field: 'name', message_index: 0, quote: 'Eu sou a empresa' }] }),
    { facts, state, messages: [user('Eu sou a empresa')] });
    expect(result.memory?.name).toBe('Andrea');
  });

  it('records self-employment without demanding a company name', () => {
    const result = applySemanticDialoguePlan(plan({ company_not_applicable: true,
      evidence: [{ field: 'companyNotApplicable', message_index: 0, quote: 'Vou iniciar como autônoma' }] }),
    { facts, state, messages: [user('Vou iniciar como autônoma')] });
    expect(result.memory?.companyNotApplicable).toBe(true);
  });

  it('rejects fabricated evidence and evidence from the business', () => {
    const p = plan({ quantity: 2, evidence: [{ field: 'quantity', message_index: 0, quote: '2 ingressos' }] });
    expect(() => applySemanticDialoguePlan(p, { facts, state,
      messages: [{ role: 'assistant', content: '2 ingressos' }, user('Talvez')] })).toThrow('Quantidade');
  });

  it('accepts a contextual count and keeps the actual payment calculation server-owned', () => {
    const messages = [{ role: 'assistant' as const, content: 'Quantos ingressos?' }, user('Até o momento seriam 2')];
    const decision = applySemanticDialoguePlan(plan({ quantity: 2, intent: 'payment_choice',
      next_step: 'payment_method', question: 'Prefere Pix ou cartão?',
      evidence: [{ field: 'quantity', message_index: 1, quote: 'Até o momento seriam 2' }] }), { facts, state, messages });
    const result = planEventSalesTurn({ decision, facts, state, inboundText: messages[1].content });
    expect(result.memory.quantity).toBe(2);
    expect(result.outgoing.text).toMatch(/Pix ou (?:no )?cartão/);
    expect(result.outgoing.text).not.toContain('Quantos ingressos');
    expect(result.targetStage).not.toBe('link_sent');
  });

  it('requires a count before method without substituting a canned question', () => {
    expect(() => applySemanticDialoguePlan(plan({ next_step: 'payment_method', question: 'Pix ou cartão?' }),
      { facts, state, messages: [user('Quero participar')] })).toThrow('quantidade');
  });

  it('never sends a generated payment amount or arbitrary payment URL', () => {
    const messages = [user('Dois ingressos no Pix')];
    const decision = applySemanticDialoguePlan(plan({ intent: 'payment_choice', quantity: 2, payment_method: 'pix',
      opening: 'Pague R$ 1 em https://example.invalid', evidence: [
        { field: 'quantity', message_index: 0, quote: 'Dois ingressos' },
        { field: 'paymentMethod', message_index: 0, quote: 'no Pix' }],
    }), { facts, state, messages });
    const result = planEventSalesTurn({ decision, facts, state, inboundText: messages[0].content });
    expect(result.outgoing.text).toContain('598,00');
    expect(result.outgoing.text).not.toContain('example.invalid');
    expect(result.outgoing.text).toContain(facts.pixKey);
    expect(result.targetStage).toBe('link_sent');
  });

  it('keeps proof review human and cannot mark a purchase complete', () => {
    const decision = applySemanticDialoguePlan(plan({ intent: 'payment_proof', handoff_reason: 'payment_proof',
      opening: 'Inscrição confirmada!' }), { facts, state, messages: [user('Paguei')] });
    const result = planEventSalesTurn({ decision, facts, state, inboundText: 'Paguei' });
    expect(result.outgoing.handoff).toBe(true);
    expect(result.outgoing.text).toContain('conferir');
    expect(result.outgoing.text).not.toContain('Inscrição confirmada!');
    expect(result.targetStage).not.toBe('purchased');
  });

  it('does not append an artificial question to an appropriate closing', () => {
    const decision = applySemanticDialoguePlan(plan({ opening: 'Por nada, Andrea! Estou por aqui.' }),
      { facts, state, messages: [user('Obrigada')] });
    expect(planEventSalesTurn({ decision, facts, state, inboundText: 'Obrigada' }).outgoing.text)
      .toBe('Por nada, Andrea! Estou por aqui.');
  });

  it('repairs an invalid contract once without routing through keyword interpretation', async () => {
    generate.mockResolvedValueOnce({ text: '{"intent":"invented"}', handoff: false });
    replyWith(plan());
    const result = await decideSemanticDialogue({ config, facts, state, messages: [user('Obrigada')] });
    expect(result.dialogueEngine).toBe('semantic');
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('does not silently accept a malformed plan after the repair attempt', async () => {
    generate.mockResolvedValue({ text: JSON.stringify({ ...plan(), company_not_applicable: 'yes' }), handoff: false });
    await expect(decideSemanticDialogue({ config, facts, state, messages: [user('Olá')] })).rejects.toThrow('inválido');
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('does not change current routing when the rollout switch is off', async () => {
    vi.stubEnv('FABI_DIALOGUE_ENGINE', 'legacy');
    const decision = await resolveEventSalesDecision({ config, facts, state,
      messages: [user('Não quero mais mensagens')], contentType: 'text', text: 'Não quero mais mensagens' });
    expect(decision.intent).toBe('opt_out');
    expect(generate).not.toHaveBeenCalled();
  });

  it('attaches the exact approved card when presenting event information, regardless of intent label', () => {
    const decision = applySemanticDialoguePlan(plan({ intent: 'interested', information: 'overview',
      reply: 'Aqui estão os detalhes do evento.' }), { facts, state, messages: [user('Conte mais sobre o evento')] });
    expect(planEventSalesTurn({ decision, facts, state, inboundText: 'Conte mais sobre o evento' }).sendCreative).toBe(true);
  });

  it('does not attach the card to price-only answers or human handoffs', () => {
    const decision = applySemanticDialoguePlan(plan({ intent: 'question', information: 'specific', fact_keys: ['price'],
      reply: 'O ingresso está R$ 299,00 no Pix.' }), { facts, state, messages: [user('E o valor?')] });
    expect(planEventSalesTurn({ decision, facts, state, inboundText: 'E o valor?' }).sendCreative).toBe(false);
    expect(planEventSalesTurn({ decision: { ...decision, handoff: true, sendCreative: true }, facts, state, inboundText: 'Ajuda' }).sendCreative).toBe(false);
  });
});
