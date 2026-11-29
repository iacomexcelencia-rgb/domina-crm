import { describe, expect, it } from 'vitest';
import type { AiConfig } from '@/lib/ai/types';
import { customerFacingReply, decideEventSalesReply } from './agent';
import { eventSalesDealFields } from './deal-fields';
import { hasSs27LotZeroOffer, pixUnitPrice, priceOfferText } from './pricing';
import { SS27, SS27_AGENT_BRIEF } from './ss27';

const facts = { name: SS27.name, eventUrl: SS27.eventUrl, pixUrl: SS27.pixUrl,
  cardUrl: SS27.cardUrl, pixKey: SS27.pixKey, pixRecipientName: SS27.pixRecipientName,
  cardQuantitySelectable: true, pixPrice: 347, cardPrice: SS27.cardPrice,
  knowledgeText: SS27.knowledgeText, agentBrief: SS27_AGENT_BRIEF };
const config = { provider: 'groq', model: 'not-called', apiKey: 'not-called' } as AiConfig;

describe('SS27 lot-zero commercial terms', () => {
  it('renders the organizer-approved offer and keeps it scoped to SS27 base prices', () => {
    expect(priceOfferText(facts)).toContain('CONDIÇÃO ESPECIAL LOTE ZERO');
    expect(priceOfferText(facts)).toContain('4x de R$ 99,25');
    expect(priceOfferText(facts)).toContain('R$ 347,00');
    expect(priceOfferText(facts)).toContain('R$ 299,00');
    expect(hasSs27LotZeroOffer({ ...facts, name: 'Outro evento' })).toBe(false);
    expect(hasSs27LotZeroOffer({ ...facts, pixPrice: 357 })).toBe(false);
  });

  it('uses R$ 347 up to four Pix tickets and R$ 299 for all five or more', () => {
    expect(pixUnitPrice(facts, 4)).toBe(347);
    expect(pixUnitPrice(facts, 5)).toBe(299);
    expect(eventSalesDealFields({ quantity: 4, quantityConfirmed: true, paymentMethod: 'pix' }, facts).value).toBe(1388);
    expect(eventSalesDealFields({ quantity: 5, quantityConfirmed: true, paymentMethod: 'pix' }, facts).value).toBe(1495);
    expect(eventSalesDealFields({ quantity: 5, quantityConfirmed: true, paymentMethod: 'card' }, facts).value).toBe(1985);
  });

  it('quotes the correct Pix total and the approved card installments', () => {
    const state = { firstReply: false, stage: 'interested' as const, memory: { name: 'Ana', eventOverviewShared: true } };
    const pix = customerFacingReply({ intent: 'payment_choice', quantity: 5, paymentMethod: 'pix', reply: '', handoff: false }, facts, state);
    expect(pix.text).toContain('R$ 1');
    expect(pix.text).toContain('R$ 1495,00');
    expect(pix.text).toContain('R$ 299,00 por inscrição');
    const card = customerFacingReply({ intent: 'payment_choice', quantity: 2, paymentMethod: 'card', reply: '', handoff: false }, facts, state);
    expect(card.text).toContain('4x de R$ 99,25 sem juros');
    expect(card.text).toContain(facts.cardUrl);
  });

  it('answers the published five-ticket offer without sending a discount request to a human', async () => {
    const result = await decideEventSalesReply({ config, facts,
      messages: [{ role: 'user', content: 'Tem desconto para 5 ingressos?' }],
      state: { firstReply: true, stage: 'new_lead', memory: {} } });
    expect(result.intent).toBe('question');
    expect(result.handoff).toBe(false);
    expect(result.reply).toContain('R$ 299,00');
    expect(result.quantity).toBeNull();
  });

  it('uses an already confirmed five-ticket count instead of asking it again', async () => {
    const result = await decideEventSalesReply({ config, facts,
      messages: [{ role: 'user', content: 'Quero 5 ingressos, tem desconto?' }],
      state: { firstReply: false, stage: 'conversation', memory: { name: 'Ana' } } });
    expect(result.quantity).toBe(5);
    expect(result.reply).toContain('R$ 1495,00');
    expect(result.reply).not.toMatch(/Quantas inscrições você gostaria/);
  });
});
