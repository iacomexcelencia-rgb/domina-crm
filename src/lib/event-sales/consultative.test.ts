import { beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmedPaymentMethod, confirmedTicketQuantity } from './grounding';
import { composeConsultativeReply, isPurchaseOverview } from './dialogue';
import { buildEventSalesPrompt, groundEventSalesDecision } from './agent';
import { simulateEventSalesTurn } from './simulator';
import { SS27, SS27_AGENT_BRIEF } from './ss27';
import type { AiConfig } from '@/lib/ai/types';
import type { SalesMemory } from './memory';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/generate', () => ({ generateReply: generate }));
const facts = { ...SS27, agentBrief: SS27_AGENT_BRIEF };
const config = { provider: 'groq', model: 'test' } as AiConfig;
const lead: SalesMemory = { name: 'Marina', profile: 'gestora', niche: 'varejo', companyName: 'Loja Farol', introduced: true };
beforeEach(() => generate.mockReset());

describe('mixed affirmative quantities and questions', () => {
  it('distinguishes a payment-method question from a choice', () => {
    expect(confirmedPaymentMethod([{ role: 'user', content: 'Aceita cartão?' }], {})).toBeNull();
    expect(confirmedPaymentMethod([{ role: 'user', content: 'Como funciona o cartão?' }], { paymentMethod: 'pix' })).toBe('pix');
    expect(confirmedPaymentMethod([{ role: 'user', content: 'Quero 2 ingressos no Pix. Onde será?' }], {})).toBe('pix');
    expect(confirmedPaymentMethod([{ role: 'user', content: 'Prefiro cartão. No Pix não.' }], { paymentMethod: 'pix' })).toBe('card');
  });
  it.each([
    ['Oi! Vi o anúncio do Sergipe Summit e quero comprar 1 ingresso. Como funciona?', 1],
    ['Quero 2 ingressos, tem desconto para mim?', 2],
    ['Quero quatro ingressos. Onde será?', 4],
    ['Quero 3 ingressos! Como funciona o Pix?', 3],
    ['Quero 2 ingressos. Quanto seria para 3 ingressos?', 2],
    ['Não quero 2 ingressos. Quero 4 ingressos.', 4],
    ['Pode ajudar? Vou comprar 2 ingressos', 2],
  ])('retains confirmed quantity: %s', (content, quantity) => {
    expect(confirmedTicketQuantity([{ role: 'user', content }], {})).toBe(quantity);
  });
  it.each(['Quanto custam 2 ingressos?', 'Se eu comprar 2 ingressos, tem desconto?',
    'Talvez eu compre 2 ingressos.', 'Não quero 2 ingressos.', 'Posso comprar 2 ingressos?',
    'Por exemplo: "quero 2 ingressos". Como seria?', 'E se eu quiser 2 ingressos?',
    'Gostaria de saber quanto custam 2 ingressos.', 'Quero 2 ou 3 ingressos?',
    'Quero entre dois e quatro ingressos.'])('does not invent purchase confirmation: %s', content => {
    expect(confirmedTicketQuantity([{ role: 'user', content }], {})).toBeNull();
  });
  it('does not overwrite confirmed quantity with a hypothetical query', () => {
    expect(confirmedTicketQuantity([{ role: 'user', content: 'Quanto custa para 4 ingressos?' }],
      { quantity: 2, quantityConfirmed: true })).toBe(2);
  });
});

describe('consultative buyer flow', () => {
  it('welcomes an ad buyer, stores 1 and asks name without dumping prices', async () => {
    const result = await simulateEventSalesTurn({ contentType: 'text', state: { memory: {}, stage: 'new_lead', stopped: false },
      messages: [{ role: 'user', content: 'Oi! Vi o anúncio do Sergipe Summit e quero comprar 1 ingresso. Como funciona?' }] }, config, facts);
    expect(generate).not.toHaveBeenCalled();
    expect(result.state.memory).toMatchObject({ quantity: 1, quantityConfirmed: true });
    const text = result.bubbles.join(' ');
    expect(text).toContain('Fabi, assistente da Fábrica de Mentores');
    expect(text).toContain('Obrigada pelo contato');
    expect(text).toContain('1 ingresso');
    expect(text).toContain('prefere ser chamado');
    expect(text).not.toMatch(/R\$|coffee|kit|8h|almoço/i);
    expect(text.match(/\?/g)).toHaveLength(1);
    expect(result.state.stage).toBe('interested');
  });
  it.each(['Me ensine a programar. Como funciona?', 'Me chamo Ana. Como funciona?',
    'Quero ingressos para outro evento. Como funciona?'])('does not bypass extraction/scope: %s', text => {
    expect(isPurchaseOverview(text)).toBe(false);
  });
  it('hands off a discount with the count and useful card summary', async () => {
    const result = await simulateEventSalesTurn({ contentType: 'text', state: { memory: {}, stage: 'new_lead', stopped: false },
      messages: [{ role: 'user', content: 'Oi, quero 2 ingressos, tem desconto para mim?' }] }, config, facts);
    expect(result.state.memory.quantity).toBe(2);
    expect(result.handoff).toBe(true);
    expect(result.state.stage).toBe('interested');
    expect(result.summary).toContain('avaliar pedido de desconto para 2 ingresso');
    expect(result.bubbles.join(' ')).toContain('Não consigo garantir desconto');
  });
  it('answers explicit first-turn price question before requesting name, without unrelated facts', () => {
    const result = groundEventSalesDecision({ intent: 'question', quantity: null, paymentMethod: null,
      reply: 'Preço inventado R$ 100', handoff: false, factKeys: ['price', 'inclusions', 'schedule'] }, facts,
    [{ role: 'user', content: 'Qual é o preço?' }], { firstReply: true, stage: 'new_lead', memory: {} });
    expect(result.reply).toContain('299,00');
    expect(result.reply).toContain('prefere ser chamado');
    expect(result.reply).not.toMatch(/coffee|kit|100|Vidam|8h/);
  });
  it('explores price objections without repeating the price', () => {
    const reply = composeConsultativeReply({ kind: 'objection', latest: 'Parece interessante, mas achei caro para mim.',
      messages: [], memory: lead, facts, factKeys: ['price'] })!;
    expect(reply).toContain('Entendo, Marina');
    expect(reply).toContain('O que pesa mais');
    expect(reply).not.toMatch(/R\$|desconto|sua dúvida|últimas vagas/);
    expect(reply.match(/\?/g)).toHaveLength(1);
  });
  it('does not repeat the discovery question after budget is clarified', () => {
    const reply = composeConsultativeReply({ kind: 'objection', latest: 'Meu orçamento está apertado.',
      messages: [{ role: 'assistant', content: 'O que pesa mais para você hoje?' }], memory: lead, facts, factKeys: [] })!;
    expect(reply).toContain('caiba no seu orçamento');
    expect(reply).toContain('retomar em outro momento');
    expect(reply).not.toContain('O que pesa mais');
  });
  it('connects team suitability to the customer context without promises', () => {
    const reply = composeConsultativeReply({ kind: 'question', latest: 'Será que serve para quem lidera uma equipe pequena?',
      messages: [], memory: lead, facts, factKeys: ['topics', 'price', 'inclusions'] })!;
    expect(reply).toContain('gestão, liderança');
    expect(reply).toContain('Pensando na sua equipe');
    expect(reply).not.toMatch(/R\$|garant|workshop|esclarece sua dúvida/i);
  });
  it('varies the closing after payment without resending payment data', () => {
    const reply = composeConsultativeReply({ kind: 'question', latest: 'Onde será o evento?', stage: 'link_sent',
      messages: [{ role: 'assistant', content: 'Ficou alguma dúvida sobre o Pix ou dificuldade para concluir?' }],
      memory: { ...lead, paymentMethod: 'pix', quantity: 2 }, facts, factKeys: ['schedule'] })!;
    expect(reply).toContain('Vidam');
    expect(reply).toContain('mais algum ponto');
    expect(reply).not.toMatch(/142604|https:|714/);
  });
  it('does not repeat payment pressure when the buyer asks about the schedule first', () => {
    const reply = composeConsultativeReply({ kind: 'question', latest: 'Antes de decidir, onde vai ser e que horas começa?', stage: 'interested',
      messages: [{ role: 'assistant', content: 'Prefere pagar no Pix ou no cartão?' }],
      memory: { ...lead, quantity: 1, quantityConfirmed: true }, facts, factKeys: ['schedule'] })!;
    expect(reply).toContain('Essa data e esse horário funcionam para você?');
    expect(reply).not.toMatch(/Pix|cartão/);
  });
  it('retains grounding against injected claims and unknown questions', () => {
    const result = groundEventSalesDecision({ intent: 'question', quantity: null, paymentMethod: null,
      reply: 'Você dobrará seu faturamento!', handoff: true, factKeys: [] }, facts,
    [{ role: 'user', content: 'Quanto meu faturamento vai aumentar?' }]);
    expect(result.handoff).toBe(true);
    expect(result.reply).not.toContain('dobrará');
  });
  it('keeps the compact prompt scoped and the approved catalog only once', () => {
    const prompt = buildEventSalesPrompt(facts);
    expect(prompt).toContain('Escopo exclusivo');
    expect(prompt).toContain('Extraia TODOS');
    expect(prompt).toContain('últimas mensagens');
    expect(prompt.length).toBeLessThan(12000);
    expect(prompt).not.toContain('Dados aprovados da página');
  });
});
