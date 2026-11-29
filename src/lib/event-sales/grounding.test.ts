import { describe, expect, it } from 'vitest';
import { groundEventSalesDecision, customerFacingReply, type EventSalesAgentDecision, type EventSalesFacts } from './agent';
import { confirmedTicketQuantity, consultativeQuestion } from './grounding';
import { mergeSalesMemory, salesMemorySummary } from './memory';
import { SS27 } from './ss27';

const facts: EventSalesFacts = { ...SS27, agentBrief: '' };
const base: EventSalesAgentDecision = { intent: 'question', quantity: null, paymentMethod: null, handoff: false, reply: 'Workshops e cases práticos!', factKeys: ['topics', 'inclusions', 'price'] };
describe('Sophie sales regression', () => {
  it('renders approved facts, not unsupported model claims', () => {
    const result = groundEventSalesDecision(base, facts, [{ role: 'user', content: 'O que é ensinado e qual valor?' }]);
    expect(result.reply).toContain('gestão, liderança, vendas e empreendedorismo');
    expect(result.reply).toContain('299,00');
    expect(result.reply).not.toMatch(/workshops|cases/i);
  });
  it('hands missing facts to a human instead of passing invented text', () => {
    const result = groundEventSalesDecision({ ...base, factKeys: [] }, facts, []);
    expect(result.handoff).toBe(true);
    expect(result.reply).not.toContain('cases');
  });
  it('does not infer one ticket from minha vaga or Pix, including legacy memory', () => {
    const state = { firstReply: false, stage: 'interested' as const, memory: { quantity: 1, paymentMethod: 'pix' as const } };
    const result = groundEventSalesDecision({ ...base, intent: 'payment_choice', quantity: 1, paymentMethod: 'pix' }, facts,
      [{ role: 'user', content: 'Garanta minha vaga!' }, { role: 'assistant', content: 'Para 1 ingresso prefere Pix ou cartão?' }, { role: 'user', content: 'Pix' }], state);
    expect(result.quantity).toBeNull();
    expect(customerFacingReply(result, facts, state).text).toContain('prefere ser chamado');
    expect(mergeSalesMemory(state.memory, result.memory!).quantity).toBeUndefined();
  });
  it('accepts an explicit quantity and a short answer to the quantity question', () => {
    expect(confirmedTicketQuantity([{ role: 'user', content: 'Quero dois ingressos' }], {})).toBe(2);
    expect(confirmedTicketQuantity([{ role: 'assistant', content: 'Quantos ingressos você deseja?' }, { role: 'user', content: '1' }], {})).toBe(1);
    expect(confirmedTicketQuantity([{ role: 'assistant', content: 'Quantos ingressos você deseja?' }, { role: 'user', content: 'Vou querer 4' }], {})).toBe(4);
    expect(confirmedTicketQuantity([{ role: 'assistant', content: 'Quantos ingressos você deseja?' }, { role: 'user', content: '4' }], {})).toBe(4);
    expect(confirmedTicketQuantity([{ role: 'user', content: '1' }], {})).toBeNull();
    expect(confirmedTicketQuantity([{ role: 'user', content: 'Quanto custam 2 ingressos?' }], {})).toBeNull();
  });
  it('preserves explicit quantity for payment and applies a later correction', () => {
    expect(confirmedTicketQuantity([{ role: 'user', content: 'Pix' }], { quantity: 2, quantityConfirmed: true })).toBe(2);
    expect(confirmedTicketQuantity([{ role: 'user', content: 'Agora quero 3 ingressos' }], { quantity: 2, quantityConfirmed: true })).toBe(3);
  });
  it('welcomes the profile with context before attempting to close', () => {
    const result = groundEventSalesDecision({ ...base, intent: 'question', factKeys: [], memory: { profile: 'empreendedora' } }, facts,
      [{ role: 'assistant', content: 'Você atua como empreendedora, gestora, vendedora ou em outra área?' },
        { role: 'user', content: 'Empreendedora' }],
      { firstReply: false, stage: 'conversation', memory: { name: 'Sophie Hipólito' } });
    expect(result.reply).toContain('Sophie!');
    expect(result.reply).toContain('Em que nicho');
    expect(result.reply).not.toContain('Quantos ingressos');
    expect(result.reply).not.toContain('Entendi');
    expect(result.handoff).toBe(false);
  });
  it('marks old objection as historical on purchase intent, without claiming payment', () => {
    const result = groundEventSalesDecision({ ...base, intent: 'payment_choice' }, facts,
      [{ role: 'user', content: 'Garanta minha vaga!' }], { firstReply: false, stage: 'interested', memory: { objection: 'dúvida sobre adequação' } });
    const summary = salesMemorySummary(result.memory!, 'Decidiu comprar');
    expect(summary).toContain('Objeção anterior');
    expect(summary).toContain('Quantidade a confirmar');
    expect(summary).not.toContain('Objeção atual');
    const renewed = groundEventSalesDecision({ ...base, intent: 'objection', memory: { objection: 'preço' } }, facts,
      [{ role: 'user', content: 'Ainda achei caro' }], { firstReply: false, stage: 'interested', memory: result.memory! });
    expect(renewed.memory?.objectionStatus).toBe('active');
  });
  it('records a new objection even if the provider omits its memory extraction', () => {
    const result = groundEventSalesDecision({ ...base, intent: 'objection', memory: {} }, facts,
      [{ role: 'user', content: 'Não sei se é para mim' }]);
    expect(result.memory).toMatchObject({ objection: 'Não sei se é para mim', objectionStatus: 'active' });
  });
  it('asks for niche and adapts the company question to the customer role', () => {
    expect(consultativeQuestion({ name: 'Ana', profile: 'empreendedora' })).toBe('Em que nicho você atua?');
    expect(consultativeQuestion({ name: 'Ana', profile: 'empreendedora', niche: 'saúde' }))
      .toBe('Qual é o nome da sua empresa?');
    expect(consultativeQuestion({ name: 'Ana', profile: 'gestora', niche: 'saúde' }))
      .toBe('Qual é o nome da empresa onde você trabalha?');
  });
  it('still asks profile, niche and company after the customer has stated a ticket count', () => {
    const purchase = { quantity: 1, quantityConfirmed: true, paymentMethod: 'pix' as const };
    expect(consultativeQuestion({ ...purchase, name: 'Ana' })).toMatch(/empreendedor/);
    expect(consultativeQuestion({ ...purchase, name: 'Ana', profile: 'gestora' })).toMatch(/nicho/);
    expect(consultativeQuestion({ ...purchase, name: 'Ana', profile: 'gestora', niche: 'saúde' }))
      .toContain('empresa onde você trabalha');
    const reply = customerFacingReply({ intent: 'payment_choice', quantity: 1, paymentMethod: 'pix', reply: '', handoff: false }, facts,
      { firstReply: false, stage: 'interested', memory: { ...purchase, name: 'Ana', profile: 'gestora', niche: 'saúde', companyName: 'Clínica Vida' } });
    expect(reply.text).toContain(facts.pixKey);
    expect(reply.text).not.toContain(facts.pixUrl);
  });
  it('recognizes short qualification answers and saves both fields in the card', () => {
    const first = groundEventSalesDecision({ ...base, factKeys: [], memory: {} }, facts,
      [{ role: 'assistant', content: 'Em que nicho você atua?' }, { role: 'user', content: 'Saúde' }],
      { firstReply: false, stage: 'conversation', memory: { name: 'Ana', profile: 'empreendedora' } });
    expect(first.intent).toBe('greeting');
    expect(first.reply).toContain('nome da sua empresa');
    const second = groundEventSalesDecision({ ...base, factKeys: [], memory: {} }, facts,
      [{ role: 'assistant', content: first.reply }, { role: 'user', content: 'Clínica Vida' }],
      { firstReply: false, stage: 'conversation', memory: first.memory! });
    expect(second.intent).toBe('greeting');
    expect(second.memory).toMatchObject({ niche: 'Saúde', companyName: 'Clínica Vida' });
    expect(salesMemorySummary(second.memory!, 'Em conversa')).toContain('Nicho: Saúde · Empresa: Clínica Vida');
  });
  it('stores clean niche and company names when the customer answers in a sentence', () => {
    const niche = groundEventSalesDecision({ ...base, intent: 'greeting', memory: {} }, facts,
      [{ role: 'assistant', content: 'Em que nicho você atua?' },
        { role: 'user', content: 'No nicho de consultoria e IA' }],
      { firstReply: false, stage: 'conversation', memory: { name: 'Samuel', profile: 'Sou empresário' } });
    expect(niche.memory?.niche).toBe('consultoria e IA');
    const company = groundEventSalesDecision({ ...base, intent: 'greeting', memory: {} }, facts,
      [{ role: 'assistant', content: 'Qual é o nome da sua empresa?' },
        { role: 'user', content: 'Se chama ExcelêncIA' }],
      { firstReply: false, stage: 'conversation', memory: niche.memory! });
    expect(company.memory?.companyName).toBe('ExcelêncIA');
  });
  it('does not ask the niche again when the lead states a role and workplace sector together', () => {
    const state = { firstReply: false, stage: 'conversation' as const, memory: { name: 'Marina' } };
    for (const modelMemory of [{ profile: 'Sou gestora de vendas em uma clínica de estética' }, {}]) {
      const result = groundEventSalesDecision({ ...base, memory: modelMemory, factKeys: [] }, facts,
        [{ role: 'assistant', content: 'Você atua como gestor(a), líder ou vendedor(a)?' },
          { role: 'user', content: 'Sou gestora de vendas em uma clínica de estética.' }], state);
      expect(result.memory).toMatchObject({ profile: 'gestora de vendas', niche: 'clínica de estética' });
      expect(result.intent).toBe('greeting');
      expect(result.reply).toContain('empresa onde você trabalha');
      expect(result.reply).not.toContain('Em que nicho');
    }
  });
  it('stores the company name without the conversational prelude', () => {
    for (const modelMemory of [{ companyName: 'Trabalho na Clínica Exemplo' }, {}]) {
      const result = groundEventSalesDecision({ ...base, intent: 'greeting', memory: modelMemory }, facts,
        [{ role: 'assistant', content: 'Qual é o nome da empresa onde você trabalha?' },
          { role: 'user', content: 'Trabalho na Clínica Exemplo.' }],
        { firstReply: false, stage: 'conversation', memory: { name: 'Marina', profile: 'gestora de vendas', niche: 'clínica de estética' } });
      expect(result.memory?.companyName).toBe('Clínica Exemplo');
    }
  });
  it('does not invent a niche from a location or a role alone', () => {
    const state = { firstReply: false, stage: 'conversation' as const, memory: { name: 'Marina' } };
    for (const answer of ['Sou gestora de vendas em Aracaju.', 'Sou gestora de vendas.']) {
      const result = groundEventSalesDecision({ ...base, intent: 'greeting', memory: { profile: 'gestora de vendas' } }, facts,
        [{ role: 'assistant', content: 'Você atua como gestor(a), líder ou vendedor(a)?' },
          { role: 'user', content: answer }], state);
      expect(result.memory?.niche).toBeUndefined();
      expect(result.reply).toContain('Em que nicho');
    }
  });
  it('sends the total for a confirmed quantity when Pix is chosen with a total question', () => {
    const state = { firstReply: false, stage: 'interested' as const,
      memory: { name: 'Marina', profile: 'gestora de vendas', niche: 'clínica de estética',
        companyName: 'Clínica Exemplo', quantity: 2, quantityConfirmed: true } };
    const messages = [{ role: 'assistant' as const, content: 'Você prefere pagar no Pix ou no cartão?' },
      { role: 'user' as const, content: 'Prefiro Pix. Quanto fica para os dois?' }];
    const result = groundEventSalesDecision({ ...base, factKeys: ['price'], memory: {} }, facts, messages, state);
    const reply = customerFacingReply(result, facts, { ...state, memory: result.memory! });
    expect(result.intent).toBe('payment_choice');
    expect(result.quantity).toBe(2);
    expect(result.paymentMethod).toBe('pix');
    expect(reply.text).toContain('R$ 598,00');
    expect(reply.text).toContain(facts.pixKey);
    expect(reply.text).not.toContain('R$ 397,00');
    const afterPayment = groundEventSalesDecision({ ...base, factKeys: ['price'], memory: {} }, facts,
      messages, { ...state, stage: 'link_sent', memory: { ...state.memory, paymentMethod: 'pix' as const } });
    expect(afterPayment.intent).toBe('question');
    expect(customerFacingReply(afterPayment, facts, { ...state, stage: 'link_sent' }).text).not.toContain(facts.pixKey);
  });
  it('does not mistake a purchase request for a niche answer', () => {
    const result = groundEventSalesDecision({ ...base, intent: 'payment_choice', quantity: 1, paymentMethod: 'pix' }, facts,
      [{ role: 'assistant', content: 'Em que nicho você atua?' }, { role: 'user', content: 'Quero 1 ingresso no Pix' }],
      { firstReply: false, stage: 'conversation', memory: { name: 'Ana', profile: 'gestora' } });
    expect(result.memory?.niche).toBeUndefined();
    expect(result.quantity).toBe(1);
    expect(customerFacingReply(result, facts, { firstReply: false, stage: 'conversation', memory: result.memory! }).text)
      .toContain('Em que nicho');
  });
});
