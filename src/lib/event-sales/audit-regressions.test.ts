import { describe, it, expect, vi } from 'vitest';
import type { AiConfig, ChatMessage } from '@/lib/ai/types';
import { confirmedPaymentMethod, confirmedTicketQuantity } from './grounding';
import { isEventInfoConsent } from './dialogue';
import { renderContextualFollowup, composeEventSalesFollowup } from './followups';
import { SS27 } from './ss27';
import { resolveEventSalesDecision, planEventSalesTurn } from './turn';
import { planPurchaseCommitment } from './commitment';
import { isAutomaticEventSalesInput } from './automatic-input';
import { splitEventSalesReply } from './messages';
import { reconcileCustomerFacts } from './agent';
const generate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/generate', () => ({ generateReply: generate }));
const config = {} as AiConfig;
const facts = { ...SS27, agentBrief: '' };
const history = (text: string): ChatMessage[] => [{ role: 'assistant', content: 'Quantos ingressos gostaria?' }, { role: 'user', content: text }];
describe('27 October live audit regressions', () => {
  it('recognizes Sou Marina and never uses Sim as a name', () => {
    const prompt:ChatMessage = { role: 'assistant', content: 'Como você prefere ser chamado(a)?' };
    expect(reconcileCustomerFacts([prompt,{role:'user',content:'Sou Marina. Sou gestora, trabalho com varejo na Loja Farol.'}],{}).name).toBe('Marina');
    expect(reconcileCustomerFacts([prompt,{role:'user',content:'Sim'}],{}).name).toBeUndefined();
  });
  it.each(['No momento só um', 'No momento só 01', 'Sozinha', 'Vou querer 4'])('understands natural quantity: %s', text => {
    expect(confirmedTicketQuantity(history(text), {})).toBe(text.endsWith('4') ? 4 : 1);
  });
  it('does not infer quantity from isolated ambiguous planning', () => {
    expect(confirmedTicketQuantity([{ role: 'user', content: 'Talvez vá sozinho' }], {})).toBeNull();
  });
  it('confirms tentative solo attendance before treating it as a purchase', async () => {
    const text = 'Penso em ir sozinho mesmo';
    const decision = await resolveEventSalesDecision({ config, messages: history(text), facts, contentType: 'text', text,
      state: { stage: 'conversation', firstReply: false, memory: { eventOverviewShared: true } } });
    expect(decision.reply).toBe('Entendi. Então seria uma inscrição, certo?');
    expect(decision.quantity).toBeNull();
    expect(confirmedTicketQuantity([...history(text), { role: 'assistant', content: decision.reply }, { role: 'user', content: 'Sim' }], {})).toBe(1);
  });
  it.each(['Pode', 'Pode sim', 'Pode enviar sim', 'Sim', 'Pode mandar', 'Bom dia, Fabi!\nPode sim!'])('accepts details only in invitation context: %s', text => {
    expect(isEventInfoConsent(text, 'Posso te mandar os detalhes por aqui?')).toBe(true);
    expect(isEventInfoConsent(text, 'Pode mandar seu comprovante?')).toBe(false);
  });
  it('retains Claudia payment preference with a future commitment', async () => {
    const text = 'Pretendo comprar no Pix, mas só posso dia 05/11';
    const messages = history(text);
    expect(confirmedPaymentMethod(messages, {})).toBe('pix');
    const result = await resolveEventSalesDecision({ config, messages, facts, contentType: 'text', text,
      state: { stage: 'interested', firstReply: false, now: '2026-10-27T13:12:00Z', memory: { name: 'Cláudia', quantity: 1, quantityConfirmed: true } } });
    expect(result.memory?.paymentMethod).toBe('pix');
    expect(result.memory?.commitment?.dueAt).toBe('2026-11-05T13:00:00.000Z');
  });
  it('handoff suspends a reminder instead of completing the agreement', () => {
    const commitment = planPurchaseCommitment({ text: 'Me lembra dia 05/11', memory: {}, now: new Date('2026-10-27T13:00Z'), knowledgeText: facts.knowledgeText })!.commitment;
    const result = planEventSalesTurn({ facts, state: { stage: 'interested', memory: { commitment }, firstReply: false }, inboundText: 'Quero falar com uma pessoa',
      decision: { intent: 'human_help', handoff: true, reply: '', quantity: null, paymentMethod: null } });
    expect(result.memory.commitment).toEqual(commitment);
    expect(result.scheduleFollowups).toBe(false);
  });
  it.each(['Deixe eu pensar', 'Estou analisando minha agenda e darei retorno assim que puder'])('does not fabricate a reminder for hesitation: %s', async text => {
    const result = await resolveEventSalesDecision({ config, messages: history(text), facts, text, contentType: 'text', state: { stage: 'interested', firstReply: false, memory: { name: 'Marina' } } });
    expect(result.intent).toBe('objection'); expect(result.handoff).toBe(false);
    expect(result.reply).not.toMatch(/deixar para outro momento|dia e horário/);
    expect(result.memory?.commitment).toBeUndefined();
  });
  it('answers inclusions paraphrase using known facts', async () => {
    const text = 'O que mais contempla?';
    const result = await resolveEventSalesDecision({ config, messages: history(text), facts, text, contentType: 'text', state: { stage: 'conversation', firstReply: false, memory: { name: 'Marina' } } });
    expect(result.handoff).toBe(false); expect(result.reply).toContain('coffee break');
  });
  it('follow-ups greet, do not pretend a reply or jump to payment', () => {
    for (const stage of ['new_lead', 'conversation', 'interested', 'link_sent']) {
      const reply = renderContextualFollowup({ facts, messages: history('Quero informações'), memory: { name: 'ÉRICA' }, stage, step: 1 });
      expect(reply).toMatch(/^Olá, Érica!/); expect(reply).not.toMatch(/Perfeito|Ótimo|dois dias|prefere Pix|quantos ingressos/i);
      expect(reply.match(/\?/g)).toHaveLength(1);
    }
  });
  it('revises model-authored unapproved facts before adopting a contextual follow-up', async () => {
    generate.mockResolvedValueOnce({ text: JSON.stringify({ send: true, next_step:'clarify', reply: 'Perfeito! São dois dias e desconto de 90%.' }) });
    generate.mockResolvedValueOnce({ text: JSON.stringify({ send:true,next_step:'clarify',reply:'Olá, Lucca! Ficou alguma dúvida sobre o evento?' }) });
    const reply = await composeEventSalesFollowup({ config, facts, messages: history('Obrigado'), memory: { name: 'Lucca' }, stage: 'conversation', step: 1 });
    expect(reply).toMatch(/^Olá, Lucca!/); expect(reply).not.toMatch(/dois dias|90%|Perfeito/);
  });
  it('filters only explicit service events and preserves legitimate leads/media', () => {
    expect(isAutomaticEventSalesInput('text', '')).toBe(true);
    expect(isAutomaticEventSalesInput('text', 'Mensagem automática: obrigada pelo contato')).toBe(true);
    expect(isAutomaticEventSalesInput('text', '123456 é seu código de confirmação do serviço')).toBe(true);
    expect(isAutomaticEventSalesInput('text', 'Este canal aqui é um assistente virtual da operadora.')).toBe(true);
    for (const text of ['Recebi sua mensagem automática, quero saber mais', 'Pode sim', 'Bom dia', 'Não quero mais mensagens', 'Sou gestora']) expect(isAutomaticEventSalesInput('text', text)).toBe(false);
    expect(isAutomaticEventSalesInput('audio', null)).toBe(false);
  });
  it('does not repeat identical text paragraphs', () => {
    expect(splitEventSalesReply('Preço confirmado.\n\nPreço confirmado.\n\nQuantos ingressos gostaria?')).toEqual(['Preço confirmado.', 'Quantos ingressos gostaria?']);
  });
});
