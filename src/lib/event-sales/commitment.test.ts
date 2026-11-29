import { describe, it, expect, vi } from 'vitest';
import { planPurchaseCommitment, resolvePurchaseDate } from './commitment';
import { eventSalesDealFields } from './deal-fields';
import { planEventSalesTurn, resolveEventSalesDecision } from './turn';
import type { AiConfig } from '@/lib/ai/types';
import { SS27 } from './ss27';
const generate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/generate', () => ({ generateReply: generate }));
const now = new Date('2026-10-25T18:00:00Z');
const facts = { ...SS27, agentBrief: '' };
const memory = { name: 'Samuel', quantity: 4, quantityConfirmed: true, paymentMethod: 'pix' as const, introduced: true };
const plan = (text: string, prior = memory) => planPurchaseCommitment({ text, memory: prior, now, knowledgeText: facts.knowledgeText });
describe('future purchase commitments', () => {
  it('keeps an explicit future-link request through a later time update without keyword triggers',()=>{
    const first=planPurchaseCommitment({text:'Me envie o link somente dia 5 de novembro',memory:{...memory,paymentMethod:'card'},now,knowledgeText:facts.knowledgeText,semanticAction:'request'})!;
    expect(first.commitment).toMatchObject({status:'scheduled',consent:true,purpose:'send_card_checkout',dueAt:'2026-11-05T13:00:00.000Z'});
    const changed=planPurchaseCommitment({text:'Pode ser às 15h',memory:{...memory,commitment:first.commitment},now,knowledgeText:facts.knowledgeText,semanticAction:'reschedule'})!;
    expect(changed.commitment.dueAt).toBe('2026-11-05T18:00:00.000Z');
  });
  it.each(['Vou pagar amanhã', 'Pago amanhã', 'Vou comprar semana que vem', 'Compro mês que vem'])('acknowledges %s without handoff or payment repetition', async text => {
    const state = { memory, stage: 'link_sent' as const, firstReply: false, now: now.toISOString() };
    const decision = await resolveEventSalesDecision({ config: {} as AiConfig, messages: [{ role: 'user', content: text }], facts, state, contentType: 'text', text });
    const result = planEventSalesTurn({ decision, facts, state, inboundText: text });
    expect(result.intent).toBe('payment_later'); expect(result.outgoing.handoff).toBe(false);
    expect(result.outgoing.text).toContain('Samuel'); expect(result.outgoing.text).not.toContain('CNPJ');
    expect(result.scheduleFollowups).toBe(false); expect(result.memory.quantity).toBe(4);
    expect(result.targetStage).toBeNull(); expect(result.summary).toContain('Compra futura');
  });
  it('offers rather than silently scheduling, then accepts confirmation', () => {
    const first = plan('Vou pagar amanhã')!;
    expect(first.commitment.status).toBe('offered'); expect(first.commitment.dueAt).toBe('2026-10-26T13:00:00.000Z');
    const accepted = planPurchaseCommitment({ text: 'Pode sim', memory: { ...memory, commitment: first.commitment }, now, knowledgeText: facts.knowledgeText })!;
    expect(accepted.commitment.status).toBe('scheduled'); expect(accepted.commitment.key).toBe(first.commitment.key);
    expect(accepted.reply).toContain('26/10/2026'); expect(accepted.reply).not.toContain('?');
  });
  it('explicit reminders do not ask for consent again', () => {
    expect(plan('Me lembra amanhã às 15h')?.commitment).toMatchObject({ status: 'scheduled', dueAt: '2026-10-26T18:00:00.000Z', consent: true });
  });
  it.each(['Vou pagar semana que vem','Vou comprar mês que vem','Vou pagar dia 31/11','Me lembra amanhã às 21h','Compro dia 25/01/2027'])('clarifies vague/invalid/out-of-window %s', text => {
    const result = plan(text)!; expect(result.commitment.status).toBe('needs_date'); expect(result.commitment.dueAt).toBeUndefined();
  });
  it.each(['Já paguei ontem', 'O evento é amanhã?', 'Vou pagar o aluguel amanhã', 'Quero falar com um humano amanhã', 'Me ensine programação amanhã', 'Me lembra de comprar pão amanhã', 'Me lembra da consulta amanhã', 'Vou pagar amanhã. Onde será o evento?'])('does not intercept %s', text => expect(plan(text)).toBeNull());
  it('reminder refusal is not a global opt-out or handoff', async () => {
    const state = { memory: { ...memory, commitment: plan('Me lembra amanhã')!.commitment }, stage: 'link_sent' as const, firstReply: false, now: now.toISOString() };
    const text = 'Cancele o lembrete';
    const decision = await resolveEventSalesDecision({ config: {} as AiConfig, messages: [{ role: 'user', content: text }], facts, state, contentType: 'text', text });
    const result = planEventSalesTurn({ decision, facts, state, inboundText: text });
    expect(result.intent).toBe('payment_later'); expect(result.memory.commitment?.status).toBe('declined');
    expect(result.scheduleFollowups).toBe(false); expect(result.outgoing.handoff).toBe(false);
  });
  it('uses Aracaju date near UTC midnight and handles calendar rollover', () => {
    expect(resolvePurchaseDate('amanhã', new Date('2026-11-01T01:00Z'))).toBe('2026-11-01T13:00:00.000Z');
    expect(resolvePurchaseDate('amanhã', new Date('2026-12-31T18:00Z'))).toBe('2027-01-01T13:00:00.000Z');
    expect(resolvePurchaseDate('dia 29/02/2027', now)).toBeNull();
  });
  it('preserves an agreed date through an FAQ and cancels it for proof/handoff', () => {
    const state = { memory: { ...memory, commitment: plan('Me lembra amanhã')!.commitment }, stage: 'link_sent' as const, firstReply: false };
    const decision = { intent: 'question' as const, quantity: 4, paymentMethod: 'pix' as const, reply: 'No local confirmado. Posso ajudar?', handoff: false };
    expect(planEventSalesTurn({ decision, facts, state, inboundText: 'Onde será?' }).memory.commitment).toEqual(state.memory.commitment);
    expect(planEventSalesTurn({ decision: { ...decision, intent: 'payment_proof' }, facts, state, inboundText: 'Paguei' }).memory.commitment?.status).toBe('completed');
  });
});
describe('live opportunity name and amount', () => {
  it('uses the stated name and multiplies confirmed Pix quantity', () => expect(eventSalesDealFields(memory, facts, 'Outro')).toEqual({ title: 'Samuel', value: 1196, currency: 'BRL' }));
  it('changes quantity and payment method without confirming a sale', () => {
    expect(eventSalesDealFields({ ...memory, quantity: 2 }, facts).value).toBe(598);
    expect(eventSalesDealFields({ ...memory, paymentMethod: 'card' }, facts).value).toBe(1588);
    expect(eventSalesDealFields({ ...memory, quantityConfirmed: false }, facts).value).toBe(0);
    expect(eventSalesDealFields({ quantity: 4, quantityConfirmed: true }, facts).value).toBe(0);
    expect(eventSalesDealFields({}, facts, '5579991189938').title).toBeUndefined();
    expect(eventSalesDealFields({}, facts, 'Suzy Seroa').title).toBe('Suzy Seroa');
  });
});
