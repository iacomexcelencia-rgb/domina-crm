import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiConfig } from '@/lib/ai/types';
import { simulateEventSalesTurn } from './simulator';
import { SS27, SS27_AGENT_BRIEF } from './ss27';
import type { SalesMemory } from './memory';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/generate', () => ({ generateReply: generate }));
const config = { provider: 'groq', model: 'test-only' } as AiConfig;
const facts = { ...SS27, agentBrief: SS27_AGENT_BRIEF };
const purchase: SalesMemory = { name: 'Samuel', quantity: 4, quantityConfirmed: true, paymentMethod: 'pix', introduced: true };
const profileQuestion = 'Me conte um pouco sobre você: atua como empreendedor, gestor ou vendedor?';
beforeEach(() => generate.mockReset());

function model(memory: SalesMemory, intent = 'greeting', extra = {}) {
  generate.mockResolvedValue({ text: JSON.stringify({ intent, quantity: null, payment_method: null,
    handoff: false, reply: '', memory, fact_keys: [], ...extra }) });
}
async function turn(text: string, previous = profileQuestion, memory: SalesMemory = purchase) {
  return simulateEventSalesTurn({ contentType: 'text',
    state: { memory, stage: 'interested', stopped: false },
    messages: [{ role: 'assistant', content: previous }, { role: 'user', content: text }],
  }, config, facts);
}

describe('combined customer qualification', () => {
  it.each([
    'Sou empresário, atuo com desenvolvimento de software e cursos de IA. Minha empresa é a ExcelêncIA.',
    'Minha empresa é a ExcelêncIA. Sou empresário e atuo com desenvolvimento de software e cursos de IA.',
    'Sou empresário\nAtuo com desenvolvimento de software e cursos de IA\nMinha empresa é a ExcelêncIA',
  ])('keeps all fields without overwriting them with the whole answer: %s', async text => {
    model({ profile: 'empresário', niche: 'desenvolvimento de software e cursos de IA', companyName: 'ExcelêncIA' });
    const result = await turn(text);
    expect(generate).toHaveBeenCalledOnce();
    expect(result.state.memory).toMatchObject({ ...purchase, profile: 'empresário',
      niche: 'desenvolvimento de software e cursos de IA', companyName: 'ExcelêncIA' });
    expect(result.bubbles.join(' ')).not.toMatch(/Em que nicho|nome da (?:sua )?empresa|atua como|Quantos ingressos/);
    expect(result.bubbles.join(' ')).toContain('1196,00');
    expect(result.state.stage).toBe('link_sent');
    expect(result.summary).toContain('Perfil: empresário · Nicho: desenvolvimento de software e cursos de IA · Empresa: ExcelêncIA');
    expect(result.handoff).toBe(false);
  });

  it('extracts multiple fields from a short answer too', async () => {
    model({ profile: 'gestor', niche: 'varejo', companyName: 'Loja Azul' });
    const result = await turn('Sou gestor no varejo e trabalho na Loja Azul');
    expect(generate).toHaveBeenCalledOnce();
    expect(result.state.memory).toMatchObject({ profile: 'gestor', niche: 'varejo', companyName: 'Loja Azul' });
    expect(result.handoff).toBe(false);
  });

  it('treats fully extracted qualification as context even if the provider calls it a doubt', async () => {
    model({ profile: 'empresário', niche: 'software', companyName: 'ExcelêncIA' }, 'question', { handoff: true });
    const result = await turn('Sou empresário, atuo com software. Minha empresa é a ExcelêncIA.');
    expect(result.handoff).toBe(false);
    expect(result.bubbles.join(' ')).not.toMatch(/encaminhar|dúvida|nicho|nome da sua empresa/);
    expect(result.bubbles.join(' ')).toContain('1196,00');
  });

  it('does not override an unanswered indirect question after qualification', async () => {
    model({ profile: 'empresário', niche: 'software' }, 'question', { handoff: true });
    const result = await turn('Sou empresário, atuo com software. Quero saber se haverá workshop exclusivo');
    expect(result.handoff).toBe(true);
  });

  it('asks only the missing company and uses employee wording', async () => {
    model({ profile: 'gestora', niche: 'varejo' });
    const result = await turn('Sou gestora e atuo no varejo');
    expect(result.bubbles.join(' ')).toContain('empresa onde você trabalha');
    expect(result.bubbles.join(' ')).not.toContain('Em que nicho');
    expect(result.state.memory.companyName).toBeUndefined();
  });

  it('extracts extra fields even when the previous question was niche', async () => {
    model({ niche: 'software', companyName: 'ExcelêncIA' });
    const result = await turn('Atuo com software, minha empresa é a ExcelêncIA', 'Em que nicho você atua?',
      { ...purchase, profile: 'empresário' });
    expect(result.state.memory).toMatchObject({ profile: 'empresário', niche: 'software', companyName: 'ExcelêncIA' });
    expect(result.bubbles.join(' ')).not.toContain('nome da sua empresa');
  });

  it('preserves payment and other fields when the client corrects the company', async () => {
    model({ companyName: 'Empresa Nova' });
    const result = await turn('Corrigindo: minha empresa é a Empresa Nova.', 'Qual é o nome da sua empresa?',
      { ...purchase, profile: 'empresário', niche: 'software', companyName: 'Empresa Antiga' });
    expect(result.state.memory).toMatchObject({ ...purchase, profile: 'empresário', niche: 'software', companyName: 'Empresa Nova' });
  });

  it('does not fill absent fields from invented model values', async () => {
    model({ profile: 'empresário', niche: 'saúde', companyName: 'Empresa Inventada' });
    const result = await turn('Sou empresário. Por enquanto só isso.');
    expect(result.state.memory.profile).toBe('empresário');
    expect(result.state.memory.niche).toBeUndefined();
    expect(result.state.memory.companyName).toBeUndefined();
    expect(result.bubbles.join(' ')).toContain('Em que nicho');
  });

  it('still answers a real event question before continuing qualification', async () => {
    model({ profile: 'gestora', niche: 'varejo' }, 'question', { fact_keys: ['schedule'] });
    const result = await turn('Sou gestora no varejo. Onde será o evento?');
    expect(result.state.memory).toMatchObject({ profile: 'gestora', niche: 'varejo' });
    expect(result.bubbles.join(' ')).toContain('Vidam');
    expect(result.handoff).toBe(false);
  });

  it('does not use profile extraction as a bypass for unrelated requests', async () => {
    model({ profile: 'empresário' }, 'other', { handoff: true });
    const result = await turn('Sou empresário, me ensine a programar');
    expect(generate).toHaveBeenCalledOnce();
    expect(result.handoff).toBe(true);
    expect(result.followupsEligible).toBe(false);
  });

  it('extracts qualification alongside an explicit purchase request', async () => {
    model({ name: 'Samuel', profile: 'empresário', niche: 'software', companyName: 'ExcelêncIA' }, 'payment_choice');
    const result = await turn('Sou empresário, atuo com software, minha empresa é a ExcelêncIA e quero 4 ingressos no Pix');
    expect(generate).toHaveBeenCalledOnce();
    expect(result.state.memory).toMatchObject({ companyName: 'ExcelêncIA', niche: 'software', quantity: 4 });
    expect(result.bubbles.join(' ')).toContain('1196,00');
  });
});
