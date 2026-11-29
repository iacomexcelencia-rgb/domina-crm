import { describe, expect, it } from 'vitest';
import { customerFacingReply, decideEventSalesReply, normalizeEventSalesDecision, type EventSalesFacts } from './agent';
import { mergeSalesMemory, salesMemorySummary } from './memory';

const facts: EventSalesFacts = {
  name: 'Sergipe Summit 2027',
  eventUrl: 'https://example.com/event',
  pixUrl: 'https://pagamento.pagbank.com.br/pix',
  cardUrl: 'https://pag.ae/82gBnUjwa',
  pixKey: '14260425000144',
  pixRecipientName: 'LUCENA E SEROA EDUCAÇÃO CORPORATIVA LTDA',
  cardQuantitySelectable: true,
  pixPrice: 357,
  cardPrice: 397,
  knowledgeText: '',
  agentBrief: 'Fabi, assistente virtual do evento.',
};

describe('SS27 customer-facing guardrails', () => {
  it('hands unrelated topics to a human without answering them or resending payment', () => {
    const result = customerFacingReply({
      intent: 'other', quantity: 3, paymentMethod: 'pix',
      reply: 'Aqui está uma consultoria completa sobre sua empresa.', handoff: false,
    }, facts, { firstReply: false, stage: 'link_sent', memory: { quantity: 3 } });
    expect(result.handoff).toBe(true);
    expect(result.text).toContain('pessoa da equipe');
    expect(result.text).not.toContain('consultoria completa');
    expect(result.text).not.toContain('3 ingressos');
    expect(result.text).not.toContain('https://');
  });
  it('greets, keeps the ticket count, and qualifies before checkout', () => {
    const result = customerFacingReply({
      intent: 'payment_choice', quantity: 1, paymentMethod: 'pix', reply: '', handoff: false,
    }, facts, { firstReply: true, stage: 'new_lead', memory: {} });
    expect(result.text).toContain('Oi! Sou a Fabi');
    expect(result.text).toContain('1 ingresso');
    expect(result.text).toContain('prefere ser chamado');
    expect(result.text).not.toContain(facts.pixUrl);
  });
  it('answers a post-link FAQ and offers a contextual next step without resending the link', () => {
    const result = customerFacingReply({
      intent: 'question', quantity: 1, paymentMethod: 'pix',
      reply: 'Será no Vidam Hotel, em Aracaju.', handoff: false,
    }, facts, { firstReply: false, stage: 'link_sent', memory: { quantity: 1, paymentMethod: 'pix' } });
    expect(result.text).toContain('Vidam Hotel');
    expect(result.text).toContain('dúvida sobre o Pix');
    expect(result.text).not.toContain('https://');
    expect(result.text).not.toContain('Sou a Fabi');
  });
  it('treats a presence check after Pix as a normal sales continuation', async () => {
    const state = { firstReply: false, stage: 'link_sent' as const,
      memory: { name: 'Samuel', profile: 'Empresário', niche: 'Software', companyName: 'Excelência',
        quantity: 4, quantityConfirmed: true, paymentMethod: 'pix' as const } };
    const decision = await decideEventSalesReply({
      config: { provider: 'groq', model: 'not-called', apiKey: 'not-called' } as Parameters<typeof decideEventSalesReply>[0]['config'],
      messages: [{ role: 'assistant', content: 'Confira o favorecido e envie o comprovante.' },
        { role: 'user', content: 'Oi, você está aí?' }],
      facts, state,
    });
    const reply = customerFacingReply(decision, facts, state);
    expect(decision.intent).toBe('greeting');
    expect(reply.handoff).toBe(false);
    expect(reply.text).toContain('Estou aqui, sim');
    expect(reply.text).toContain('Posso ajudar em algo?');
    expect(reply.text).toContain('dificuldade com o Pix');
    expect(reply.text).not.toContain(facts.pixKey);
    expect(reply.text).not.toContain('1428');
    expect(reply.text).not.toContain('comprovante');
  });
  it('introduces Fabi to a new lead who only checks if someone is there', async () => {
    const state = { firstReply: true, stage: 'new_lead' as const, memory: {} };
    const decision = await decideEventSalesReply({
      config: { provider: 'groq', model: 'not-called', apiKey: 'not-called' } as Parameters<typeof decideEventSalesReply>[0]['config'],
      messages: [{ role: 'user', content: 'Alô, está aí?' }], facts, state,
    });
    const reply = customerFacingReply(decision, facts, state);
    expect(reply.handoff).toBe(false);
    expect(reply.text).toContain('Sou a Fabi');
    expect(reply.text).toContain('prefere ser chamado');
  });
  it('keeps profile and objection when the next reply only selects Pix', () => {
    const memory = mergeSalesMemory({ name: 'Maria', profile: 'Gestora', objection: 'Preço', quantity: 1 }, { paymentMethod: 'pix' });
    expect(memory).toMatchObject({ name: 'Maria', profile: 'Gestora', objection: 'Preço', quantity: 1, paymentMethod: 'pix' });
    expect(salesMemorySummary(memory, 'Link enviado')).toContain('Perfil: Gestora');
  });
  it('answers a question without treating multiple tickets as an automatic handoff', () => {
    const result = customerFacingReply({
      intent: 'question', quantity: 3, paymentMethod: 'pix',
      reply: 'Pode pagar aqui.', handoff: false,
    }, facts);
    expect(result.handoff).toBe(false);
    expect(result.text).not.toContain(facts.pixUrl);
  });
  it('remembers a stated quantity instead of asking for it again', () => {
    const decision = normalizeEventSalesDecision({
      intent: 'interested', quantity: 1, paymentMethod: 'pix', reply: '', handoff: false,
    });
    expect(decision.intent).toBe('payment_choice');
    const reply = customerFacingReply(decision, facts, {
      firstReply: true, stage: 'new_lead', memory: { quantity: 1, quantityConfirmed: true, paymentMethod: 'pix' },
    }).text;
    expect(reply).toContain('1 ingresso');
    expect(reply).toContain('prefere ser chamado');
    expect(reply).not.toContain(facts.pixUrl);
  });
  it('requests quantity before a payment link', () => {
    expect(customerFacingReply({
      intent: 'payment_choice', quantity: null, paymentMethod: 'pix', reply: '', handoff: false,
    }, facts).text).not.toContain('https://');
  });
  it('calculates multiple Pix tickets and sends only the approved CNPJ', () => {
    const result = customerFacingReply({
      intent: 'payment_choice', quantity: 2, paymentMethod: 'pix', reply: '', handoff: false,
    }, facts);
    expect(result.handoff).toBe(false);
    expect(result.text).toContain('R$ 714,00');
    expect(result.text).toContain(facts.pixKey);
    expect(result.text).toContain(facts.pixRecipientName);
    expect(result.text).not.toContain(facts.pixUrl);
  });
  it('uses the quantity-editable checkout for multiple card tickets', () => {
    const result = customerFacingReply({
      intent: 'payment_choice', quantity: 2, paymentMethod: 'card', reply: '', handoff: false,
    }, facts);
    expect(result.handoff).toBe(false);
    expect(result.text).toContain(facts.cardUrl);
    expect(result.text).toContain('Editar');
  });
  it('routes a discount request to a human without promising a reduction', async () => {
    const decision = await decideEventSalesReply({
      config: { provider: 'groq', model: 'not-called', apiKey: 'not-called' } as Parameters<typeof decideEventSalesReply>[0]['config'],
      messages: [{ role: 'user', content: 'Tem desconto para 3 ingressos?' }],
      facts,
      state: { firstReply: false, stage: 'interested', memory: { quantity: 3, quantityConfirmed: true } },
    });
    const reply = customerFacingReply(decision, facts);
    expect(decision.intent).toBe('human_help');
    expect(reply.handoff).toBe(true);
    expect(reply.text).not.toMatch(/R\$|https:/);
  });
  it('asks for the payment method in a warm, contextual way', () => {
    const result = customerFacingReply({
      intent: 'payment_choice', quantity: 1, paymentMethod: null, reply: '', handoff: false,
    }, facts, { firstReply: false, stage: 'conversation', memory: { name: 'Samuel', quantity: 1, quantityConfirmed: true, profile: 'Empresário', niche: 'Educação', companyName: 'Fábrica' } });
    expect(result.text).toContain('Bacana, Samuel!');
    expect(result.text).toContain('Já anotei seu interesse em 1 ingresso');
    expect(result.text).toContain('R$ 357,00');
    expect(result.text).toContain('Pix ou no cartão');
  });
  it('does not call a receipt a confirmed purchase', () => {
    const result = customerFacingReply({
      intent: 'payment_proof', quantity: 1, paymentMethod: 'pix', reply: '', handoff: false,
    }, facts);
    expect(result.text).toContain('só será confirmada depois');
    expect(result.handoff).toBe(true);
  });
});
