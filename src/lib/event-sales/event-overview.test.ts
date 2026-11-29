import { describe, expect, it } from 'vitest';
import type { AiConfig, ChatMessage } from '@/lib/ai/types';
import { simulateEventSalesTurn } from './simulator';
import type { SimulatorState } from './simulator-types';
import { customerFacingReply, groundEventSalesDecision } from './agent';
import { guardFollowupSequence } from './followups';
import { consultativeQuestion } from './grounding';
import { SS27, SS27_AGENT_BRIEF } from './ss27';

const facts = { name: SS27.name, eventUrl: SS27.eventUrl, pixUrl: SS27.pixUrl,
  cardUrl: SS27.cardUrl, pixKey: SS27.pixKey, pixRecipientName: SS27.pixRecipientName,
  cardQuantitySelectable: true, pixPrice: SS27.pixPrice, cardPrice: SS27.cardPrice,
  knowledgeText: SS27.knowledgeText, agentBrief: SS27_AGENT_BRIEF };
const config = { provider: 'groq', model: 'not-called', apiKey: 'not-called' } as AiConfig;

describe('Fabi paid-traffic information flow', () => {
  it('answers the ad message with approved event information before qualification', async () => {
    const result = await simulateEventSalesTurn({ contentType: 'text',
      state: { memory: {}, stage: 'new_lead', stopped: false },
      messages: [{ role: 'user', content: 'Olá, Tenho interesse e quero mais informações sobre o evento 📲' }],
    }, config, facts);
    const reply = result.bubbles.join(' ');
    expect(reply).toContain('Sou a Fabi, assistente da Fábrica de Mentores');
    expect(reply).toContain('23 de janeiro de 2027');
    expect(reply).toContain('Vidam Hotel');
    expect(reply).toContain('Ana Artigas');
    expect(reply).toContain(SS27.eventUrl);
    expect(reply).toMatch(/O que mais te interessa/);
    expect(reply).not.toMatch(/prefere ser chamado|assistente virtual|R\$ 299/);
    expect(result.state.memory.eventOverviewShared).toBe(true);
    expect(result.handoff).toBe(false);
    expect(result.creative).toBe('/events/sergipe-summit-2027.jpeg');
  });

  it('lets a buyer advance directly to a two-ticket checkout after the overview', async () => {
    const first = await simulateEventSalesTurn({ contentType: 'text',
      state: { memory: {}, stage: 'new_lead', stopped: false },
      messages: [{ role: 'user', content: 'Quero mais informações sobre o evento' }],
    }, config, facts);
    const messages: ChatMessage[] = [{ role: 'user', content: 'Quero mais informações sobre o evento' },
      ...first.bubbles.map(content => ({ role: 'assistant' as const, content })),
      { role: 'user', content: 'Quero 2 ingressos no cartão' }];
    const second = await simulateEventSalesTurn({ contentType: 'text',
      state: first.state, messages,
    }, config, facts);
    expect(second.bubbles.join(' ')).toContain(SS27.cardUrl);
    expect(second.bubbles.join(' ')).not.toMatch(/prefere ser chamado|nome da empresa/);
    expect(second.state.stage).toBe('link_sent');
    expect(second.state.memory.quantity).toBe(2);
  });

  it('also prepares the supplied creative when explicitly requested', async () => {
    const result = await simulateEventSalesTurn({ contentType: 'text',
      state: { memory: {}, stage: 'new_lead', stopped: false },
      messages: [{ role: 'user', content: 'Você pode me mandar o cartaz do evento?' }],
    }, config, facts);
    expect(result.creative).toBe('/events/sergipe-summit-2027.jpeg');
    expect(result.bubbles.join(' ')).toContain(SS27.eventUrl);
    expect(result.handoff).toBe(false);
  });

  it('answers truthfully when asked whether Fabi is AI', async () => {
    const result = await simulateEventSalesTurn({ contentType: 'text',
      state: { memory: {}, stage: 'new_lead', stopped: false },
      messages: [{ role: 'user', content: 'Você é uma IA?' }],
    }, config, facts);
    expect(result.bubbles.join(' ')).toContain('assistente de IA');
    expect(result.handoff).toBe(false);
  });

  it('keeps Raimundo in the sale when he wants to think about Pix or card', async () => {
    const result = await simulateEventSalesTurn({ contentType: 'text',
      state: { memory: { name: 'Raimundo' }, stage: 'interested', stopped: false },
      messages: [
        { role: 'assistant', content: 'Perfeito, Raimundo. Para seguir com sua participação, prefere Pix ou cartão?' },
        { role: 'user', content: 'Deixe eu pensar' },
      ],
    }, config, facts);
    const reply = result.bubbles.join(' ');
    expect(result.intent).toBe('objection');
    expect(result.handoff).toBe(false);
    expect(reply).toContain('Raimundo');
    expect(reply).toMatch(/Pix e cartão|o que você gostaria de comparar/i);
    expect(reply).not.toMatch(/outro momento|lembrete|qual dia|para qual dia/i);
    expect(result.state.memory.commitment).toBeUndefined();
  });

  it('asks about the business before prices after a general information request', () => {
    const state = { memory: { name: 'Levva Fitness', eventOverviewShared: true }, stage: 'conversation' as const, firstReply: false };
    const decision = groundEventSalesDecision({ intent: 'greeting', quantity: null,
      paymentMethod: null, reply: '', handoff: false, memory: { goal: 'vendas para minha empresa de moda fitness' } }, facts,
    [{ role: 'assistant', content: 'O que mais chamou sua atenção no evento?' },
      { role: 'user', content: 'Vendas para minha empresa de moda fitness' }], state);
    const reply = customerFacingReply(decision, facts, state).text;
    expect(reply).toMatch(/Em que ramo você atua/);
    expect(reply).not.toMatch(/R\$|Quantos ingressos/);
    expect(reply).not.toMatch(/prefere (?:pagar )?(?:no )?Pix ou (?:no )?cartão/i);
  });

  it('answers a short yes to the scheduled invitation and uses a known CRM name', async () => {
    const invitation = 'Olá Ana! Aqui é a Fabi, assistente da Fábrica de Mentores. Posso te mandar os detalhes por aqui?';
    const result = await simulateEventSalesTurn({ contentType: 'text',
      state: { memory: { name: 'Ana' }, stage: 'base', stopped: false },
      messages: [{ role: 'assistant', content: invitation }, { role: 'user', content: 'Sim, pode mandar' }],
    }, config, facts);
    const reply = result.bubbles.join(' ');
    expect(reply).toContain('23 de janeiro de 2027');
    expect(reply).toContain('Ana Artigas');
    expect(reply).toMatch(/O que mais te interessa/);
    expect(reply).not.toMatch(/Como você prefere ser chamada|assistente virtual/);
    expect(result.state.memory.eventOverviewShared).toBe(true);
  });

  it('sends event details before qualification after a greeting and consent', async () => {
    const invitation = 'Olá JACQUELINE! Aqui é a Fabi, assistente da Fábrica de Mentores. O Sergipe Summit 2027 será dia 23 de janeiro, em Aracaju. Posso te mandar os detalhes por aqui?';
    const result = await simulateEventSalesTurn({ contentType: 'text',
      state: { memory: { name: 'JACQUELINE SILVA' }, stage: 'base', stopped: false },
      messages: [{ role: 'assistant', content: invitation },
        { role: 'user', content: 'Bom dia, Fabi!\nPode sim!' }],
    }, config, facts);
    const reply = result.bubbles.join(' ');
    expect(reply).toContain('Vidam Hotel');
    expect(reply).toContain('Ana Artigas');
    expect(reply).toContain(SS27.eventUrl);
    expect(reply).toMatch(/O que mais te interessa/);
    expect(reply).not.toMatch(/Me conte um pouco sobre você|Em que ramo você atua/);
    expect(result.state.memory.eventOverviewShared).toBe(true);
    expect(result.handoff).toBe(false);
  });

  it('repairs event details missed before an existing qualification answer', async () => {
    const result = await simulateEventSalesTurn({ contentType: 'text',
      state: { memory: { name: 'JACQUELINE SILVA' }, stage: 'interested', stopped: false },
      messages: [
        { role: 'assistant', content: 'Posso te mandar os detalhes por aqui?' },
        { role: 'user', content: 'Bom dia, Fabi!\nPode sim!' },
        { role: 'assistant', content: 'Que bom, JACQUELINE! Me conte um pouco sobre você: atua como empreendedor(a), empresário(a), gestor(a)/líder de equipe ou vendedor(a)?' },
        { role: 'user', content: 'Sou empresária' },
      ],
    }, config, facts);
    const reply = result.bubbles.join(' ');
    expect(reply).toContain('Vidam Hotel');
    expect(reply).toContain('Ana Artigas');
    expect(reply).toContain(SS27.eventUrl);
    expect(reply).toMatch(/O que mais te interessa/);
    expect(reply).not.toMatch(/Me conte um pouco sobre você|Em que ramo você atua/);
    expect(result.state.memory.profile).toMatch(/empresária/);
    expect(result.state.memory.eventOverviewShared).toBe(true);
  });

  it('keeps the consultative order and shares prices after learning the company', () => {
    const stage = 'conversation' as const;
    const base = { goal: 'liderança', eventOverviewShared: true };
    expect(consultativeQuestion(base, stage, facts)).toMatch(/prefere ser chamado/);
    expect(consultativeQuestion({ ...base, name: 'Ana' }, stage, facts)).toMatch(/ramo você atua/);
    expect(consultativeQuestion({ ...base, name: 'Ana', niche: 'educação' }, stage, facts)).toMatch(/nome da empresa/);
    const offer = consultativeQuestion({ ...base, name: 'Ana', niche: 'educação', companyName: 'Exemplo' }, stage, facts);
    expect(offer).toContain('R$ 299,00');
    expect(offer).toMatch(/Quantos ingressos gostaria/);
    expect(offer).not.toMatch(/Pix ou cartão/);
    expect(consultativeQuestion({ ...base, quantity: 2, quantityConfirmed: true }, stage, facts)).toMatch(/Pix ou cartão/);
  });

  it('continues from an invited contact through interest, sector and company without asking her name again', async () => {
    const messages: ChatMessage[] = [
      { role: 'assistant', content: 'Olá Ana! Posso te mandar os detalhes por aqui?' },
      { role: 'user', content: 'Sim, pode mandar' },
    ];
    let state: SimulatorState = { memory: { name: 'Ana' }, stage: 'base', stopped: false };
    const turns = [
      { answer: null, expect: /O que mais te interessa/ },
      { answer: 'Liderança', expect: /Em que ramo você atua/ },
      { answer: 'Educação corporativa', expect: /nome da empresa/ },
      { answer: 'Instituto Ana', expect: /R\$ 299,00[\s\S]*Quantos ingressos/ },
    ];
    for (const turn of turns) {
      if (turn.answer) messages.push({ role: 'user', content: turn.answer });
      const result = await simulateEventSalesTurn({ contentType: 'text', messages, state }, config, facts);
      expect(result.bubbles.join(' ')).toMatch(turn.expect);
      if (turn.answer === 'Liderança') expect(result.bubbles.join(' ')).toContain('Liderança é um dos temas do Summit.');
      expect(result.bubbles.join(' ')).not.toMatch(/prefere ser chamad|assistente virtual/i);
      messages.push(...result.bubbles.map(content => ({ role: 'assistant' as const, content })));
      state = result.state;
    }
    expect(state.memory).toMatchObject({ name: 'Ana', goal: 'Liderança', niche: 'Educação corporativa', companyName: 'Instituto Ana' });
  });

  it('repairs a premature follow-up payment question for Levva', () => {
    const reply = guardFollowupSequence('Para seguir com seu ingresso, prefere Pix ou cartão?', {
      facts, memory: { name: 'Levva Fitness', quantityConfirmed: false },
      messages: [{ role: 'assistant', content: 'As palestras tratam de gestão, liderança e vendas.' }],
    });
    expect(reply).toContain('R$ 299,00');
    expect(reply).toMatch(/Quantos ingressos gostaria/);
    expect(reply).not.toMatch(/prefere Pix ou cartão/i);
  });

  it('does not ask quantity in a follow-up before sharing the prices', () => {
    const reply = guardFollowupSequence('Quantos ingressos você gostaria?', {
      facts, memory: { name: 'Ana', eventOverviewShared: true },
      messages: [{ role: 'assistant', content: 'O Sergipe Summit terá palestras de Ana Artigas.' }],
    });
    expect(reply).toContain('R$ 299,00');
    expect(reply).toMatch(/Quantos ingressos gostaria/);
  });

  it('recognizes an event overview already sent in an older conversation', () => {
    const decision = groundEventSalesDecision({ intent: 'greeting', quantity: null,
      paymentMethod: null, reply: '', handoff: false, memory: { goal: 'vendas' } }, facts,
    [{ role: 'assistant', content: 'Palestrantes anunciados: Ana Artigas e Claudio Diogo.' },
      { role: 'assistant', content: 'O que você mais busca no evento?' },
      { role: 'user', content: 'Quero melhorar as vendas' }],
    { memory: { name: 'Levva Fitness', profile: 'Empreendedor', niche: 'Moda Fitness', companyName: 'Levva Fitness' },
      stage: 'conversation', firstReply: false });
    expect(decision.memory?.eventOverviewShared).toBe(true);
    expect(decision.reply).toContain('R$ 299,00');
    expect(decision.reply).toMatch(/Quantos ingressos/);
    expect(decision.reply).not.toMatch(/prefere.*Pix.*cartão/i);
  });

  it('repairs the missed event answer after Alex replies to an old qualification question', () => {
    const state = { memory: { name: 'Alex' }, stage: 'new_lead' as const, firstReply: false };
    const decision = groundEventSalesDecision({ intent: 'greeting', quantity: null,
      paymentMethod: null, reply: '', handoff: false, memory: { profile: 'Empreendedor' } }, facts,
    [{ role: 'user', content: 'Olá, Tenho interesse e quero mais informações sobre o evento 📲' },
      { role: 'assistant', content: 'Que bom ter você por aqui! Atua como empresário ou empreendedor?' },
      { role: 'user', content: 'Empreendedor' }], state);
    const reply = customerFacingReply(decision, facts, state).text;
    expect(reply).toContain('23 de janeiro de 2027');
    expect(reply).toContain('Ana Artigas');
    expect(reply).not.toMatch(/em que nicho|nome da empresa/i);
    expect(decision.memory?.eventOverviewShared).toBe(true);
  });
});
