import { afterEach, describe, expect, it, vi } from 'vitest';
import { applySemanticDialoguePlan, type DialoguePlan } from './semantic-dialogue';
import { planEventSalesTurn } from './turn';
import { customerFacingReply, type SalesConversationState } from './agent';
import { SS27, SS27_AGENT_BRIEF } from './ss27';
import { isSs27BlackExpired, pixUnitPrice, priceOfferText } from './pricing';
import { blackSummitTexts } from './black-summit';
import type { ChatMessage } from '@/lib/ai/types';

const facts = { ...SS27, agentBrief: SS27_AGENT_BRIEF };
const state: SalesConversationState = { firstReply: false, stage: 'interested', memory: {
  name: 'Laisa', quantity: 2, quantityConfirmed: true, paymentMethod: 'card', pricesShared: true,
} };
const user = (content: string): ChatMessage => ({ role: 'user', content });
const plan = (fields: Partial<DialoguePlan> = {}): DialoguePlan => ({ input_kind: 'customer',
  intent: 'question', reply: 'O evento será em 23 de janeiro de 2027.', next_step: 'payment_support',
  information: 'specific', fact_keys: ['schedule'], handoff_reason: 'none', memory: {},
  name_correction: false, company_not_applicable: false, quantity: null, payment_method: null, evidence: [], ...fields,
});
function turn(p: DialoguePlan, s = state, messages = [user('Vai ser em cartão. Até quando posso pagar?')]) {
  const decision = applySemanticDialoguePlan(p, { facts, state: s, messages });
  return planEventSalesTurn({ decision, facts, state: s, inboundText: messages.at(-1)!.content });
}
afterEach(() => vi.useRealTimers());

describe('card checkout continuity', () => {
  it('requires a current resend request before repeating delivered Pix instructions',()=>{
    const s={...state,stage:'link_sent' as const,memory:{...state.memory,paymentMethod:'pix' as const}};
    const messages:ChatMessage[]=[{role:'assistant',content:`Chave Pix: ${facts.pixKey}`},user('Tá certo, vou fazer.')];
    expect(()=>turn(plan({intent:'payment_choice',next_step:'payment_support',fact_keys:[]}),s,messages)).toThrow('já foram enviados');
    const resend=[messages[0],user('Reenvie a chave, por favor.')];
    const result=turn(plan({intent:'payment_choice',next_step:'payment_support',fact_keys:[],repeat_payment:true,evidence:[{field:'paymentDelivery',message_index:1,quote:'Reenvie a chave'}]}),s,resend);
    expect(result.outgoing.text).toContain(facts.pixKey);
  });
  it('keeps a concurrent answer when a semantic purchase still needs quantity',()=>{
    const result=turn(plan({intent:'payment_choice',next_step:'quantity',fact_keys:['schedule','price'],reply:'O evento será em janeiro. No Pix é R$ 299 por inscrição. Quantos ingressos você procura?'}),{...state,memory:{}},[user('Quero comprar, mas o evento é em janeiro mesmo?')]);
    expect(result.outgoing.text).toContain('O evento será em janeiro');
    expect(result.outgoing.text).toContain('Quantos ingressos');
    expect(result.outgoing.text).not.toContain(facts.cardUrl);
  });
  it('remembers the price when it accompanies the event overview', () => {
    const result = turn(plan({ information: 'overview', fact_keys: ['price'], next_step: 'quantity',
      reply: 'O ingresso está R$ 299 no Pix. Quantas inscrições você procura?' }),
      { ...state, memory: {} }, [user('Quero saber mais sobre o evento')]);
    expect(result.memory.pricesShared).toBe(true);
    expect(result.sendCreative).toBe(true);
  });
  it('sends the checkout with a concurrent FAQ and no qualification gate', () => {
    const result = turn(plan());
    expect(result.outgoing.text).toContain(facts.cardUrl);
    expect(result.outgoing.text).toContain('R$ 794,00');
    expect(result.outgoing.text).toContain('23 de janeiro');
    expect(result.outgoing.text).not.toMatch(/posso.*enviar|nome.*empresa|05\/11/);
    expect(result.targetStage).toBe('link_sent');
    expect(result.scheduleFollowups).toBe(true);
    expect(result.outgoing.handoff).toBe(false);
  });
  it('does not lose the checkout when only the unanswered deadline needs a human', () => {
    const result = turn(plan({ intent: 'human_help', handoff_reason: 'unsupported_fact', next_step: 'handoff',
      fact_keys: [], reply: 'Sobre o prazo do cartão, a equipe precisa confirmar.' }));
    expect(result.outgoing.text).toContain(facts.cardUrl);
    expect(result.outgoing.text).toContain('prazo do cartão');
    expect(result.targetStage).toBe('link_sent');
    expect(result.outgoing.handoff).toBe(true);
    expect(result.scheduleFollowups).toBe(false);
  });
  it('keeps a location answer even when the model prioritizes the purchase intent', () => {
    const result = turn(plan({ intent: 'payment_choice', reply: 'Será no Vidam Hotel, em Aracaju.' }));
    expect(result.outgoing.text).toContain('Vidam Hotel');
    expect(result.outgoing.text).toContain(facts.cardUrl);
  });
  it('explains an unconfirmed deadline alongside checkout even with payment intent', () => {
    const result = turn(plan({ intent: 'payment_choice', handoff_reason: 'unsupported_fact',
      next_step: 'handoff', fact_keys: [], reply: 'Vou confirmar com a equipe o prazo para pagar no cartão.' }));
    expect(result.outgoing.text).toContain('confirmar com a equipe o prazo');
    expect(result.outgoing.text).toContain(facts.cardUrl);
    expect(result.outgoing.handoff).toBe(true);
  });
  it('requires correction instead of another question about confirmed choices', () => {
    for (const next_step of ['name','company','quantity','payment_method','clarify'] as const) {
      expect(() => turn(plan({ next_step }))).toThrow('Quantidade e cartão já escolhidos');
    }
  });
  it.each(['payment_later','objection','not_interested','opt_out','payment_proof','other','human_help'] as const)(
    'does not convert %s into an unsolicited checkout', intent => {
      const handoff_reason = intent === 'payment_proof' ? 'payment_proof' : intent === 'other' ? 'out_of_scope' : intent === 'human_help' ? 'requested_human' : 'none';
      const result = turn(plan({ intent, handoff_reason, next_step: 'none', information: 'none', fact_keys: [], reply: 'Combinado, respeito seu pedido.' }));
      expect(result.outgoing.text).not.toContain(facts.cardUrl);
      expect(result.targetStage).not.toBe('link_sent');
  });
  it('does not repeat a delivered link during a later FAQ', () => {
    for (const s of [state, { ...state, stage: 'link_sent' as const }]) {
      const result = turn(plan(), s, [{ role: 'assistant', content: facts.cardUrl }, user('Onde será?')]);
      expect(result.outgoing.text).not.toContain(facts.cardUrl);
    }
  });
  it('does not treat a price hypothesis as confirmed quantity or method', () => {
    const result = turn(plan({ next_step: 'none' }), { ...state, memory: {} }, [user('Quanto fica se forem duas no cartão?')]);
    expect(result.outgoing.text).not.toContain(facts.cardUrl);
    expect(result.targetStage).not.toBe('link_sent');
  });
  it('can recover choices from a human conversation with customer evidence', () => {
    const result = turn(plan({ quantity: 2, payment_method: 'card', evidence: [
      { field: 'quantity', message_index: 1, quote: 'Duas' },
      { field: 'paymentMethod', message_index: 3, quote: 'Vai ser em cartão' },
    ] }), { ...state, memory: {} }, [
      { role: 'assistant', content: 'Quantas inscrições?', ...{ source: 'human' } }, user('Duas'),
      { role: 'assistant', content: 'Pix ou cartão?', ...{ source: 'human' } }, user('Vai ser em cartão'), user('Até quando posso pagar?'),
    ]);
    expect(result.outgoing.text).toContain(facts.cardUrl);
    expect(result.memory.quantityConfirmed).toBe(true);
  });
});

describe('approved Black price and dates', () => {
  it.each([1,2,4,5,10])('charges R$ 299 per Pix ticket for %i tickets', quantity => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-03T12:00:00Z'));
    expect(pixUnitPrice(facts, quantity)).toBe(299);
    const reply = customerFacingReply({ intent: 'payment_choice', quantity, paymentMethod: 'pix', reply: '', handoff: false, dialogueEngine: 'semantic' }, facts);
    expect(reply.text).toContain(`R$ ${(quantity * 299).toFixed(2).replace('.', ',')}`);
    expect(reply.text).not.toMatch(/347|mínimo|5 inscrições|cinco/);
  });
  it('keeps the card price and avoids an invented cutoff hour or event date', () => {
    expect(priceOfferText(facts)).toContain('4x de R$ 99,25');
    expect(facts.cardPrice).toBe(397);
    expect(facts.knowledgeText).toContain('23/01/2027');
    expect(facts.knowledgeText).toContain('somente a data limite');
    expect(blackSummitTexts(facts.knowledgeText, facts.agentBrief)).toEqual({ knowledgeText: facts.knowledgeText, agentBrief: facts.agentBrief });
  });
  it('does not keep issuing the expired Pix offer or guess the next price', () => {
    expect(isSs27BlackExpired(facts, new Date('2026-11-10T12:00:00-03:00'))).toBe(false);
    expect(isSs27BlackExpired(facts, new Date('2026-11-11T23:59:59-03:00'))).toBe(false);
    expect(isSs27BlackExpired(facts, new Date('2026-11-12T02:59:59Z'))).toBe(false);
    expect(isSs27BlackExpired(facts, new Date('2026-11-12T03:00:00Z'))).toBe(false);
    expect(isSs27BlackExpired(facts, new Date('2026-11-13T23:59:59-03:00'))).toBe(false);
    expect(isSs27BlackExpired(facts, new Date('2026-11-14T03:00:00Z'))).toBe(true);
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-14T00:00:00-03:00'));
    const reply = customerFacingReply({ intent: 'payment_choice', quantity: 2, paymentMethod: 'pix', reply: '', handoff: false, dialogueEngine: 'semantic' }, facts);
    expect(reply.handoff).toBe(true);
    expect(reply.text).not.toContain(facts.pixKey);
    expect(reply.text).not.toMatch(/347|357/);
  });
});
