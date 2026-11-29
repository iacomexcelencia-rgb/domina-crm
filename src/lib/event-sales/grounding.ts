import type { ChatMessage } from '@/lib/ai/types';
import type { EventSalesFacts } from './agent';
import type { SalesMemory } from './memory';
import { hasSs27CardInstallments, cardInstallmentAmount, priceOfferText } from './pricing';

export const FACT_KEYS = ['schedule', 'topics', 'speakers', 'inclusions', 'price', 'installments'] as const;
export type FactKey = typeof FACT_KEYS[number];

/** Only operator-approved text and configured prices can become factual copy. */
export function approvedSalesFacts(facts: EventSalesFacts): Partial<Record<FactKey, string>> {
  const lines = facts.knowledgeText.split('\n').map(line => line.trim());
  const find = (pattern: RegExp) => lines.find(line => pattern.test(line));
  return {
    schedule: find(/^Evento:/i)?.replace(/^Evento:\s*/i, ''),
    topics: find(/^Foco:/i) ? find(/^Foco:/i)!.split(/\.\s/)[0].replace(/^Foco:\s*/i, 'Os temas do evento são ') + '.' : undefined,
    speakers: find(/^Palestrantes anunciados:/i)?.split(' A programação')[0],
    inclusions: find(/^Cada ingresso inclui/i),
    installments: hasSs27CardInstallments(facts)
      ? `No cartão: 4x de R$ ${cardInstallmentAmount(facts).toFixed(2).replace('.', ',')}, total R$ ${facts.cardPrice.toFixed(2).replace('.', ',')} sem juros por inscrição.`
      : find(/^No cartão,/i)?.split(' Não prometer')[0],
    price: priceOfferText(facts),
  };
}

const NUMBERS: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3,
  quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const NUM = '(\\d{1,3}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)';
const clean = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Do not turn "minha vaga", a price, or a date into a ticket count. */
export function confirmedTicketQuantity(messages: ChatMessage[], memory: SalesMemory): number | null {
  let quantity = memory.quantityConfirmed === true ? memory.quantity ?? null : null;
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role !== 'user') continue;
    const text = clean(messages[i].content);
    if (/\b(nao sei quantos|ainda nao sei a quantidade|quantidade indefinida)\b/.test(text)) {
      quantity = null;
      continue;
    }
    // Inspect each clause: a question must not erase "quero 2 ingressos"
    // in another clause. Quotations/hypotheticals still cannot confirm a sale.
    const clauses = text.replace(/[“"«][\s\S]*?[”"»]/g, '').split(/(?<=[.!?;\n])\s*|,\s*|\s+(?:mas|por[eé]m)\s+/);
    const affirmative = clauses.filter(clause =>
      !/\b(se eu|talvez|nao quero|nao sao|exemplo|hipotetico|caso eu)\b/.test(clause) &&
      !new RegExp(`\\b${NUM}\\s+(?:ou|a|ate|e)\\s+${NUM}\\b`).test(clause) &&
      (!clause.includes('?') || /^\s*(?:oi[! ]*|ola[! ]*|eu |agora |na verdade )*(?:vou querer|quero|vou comprar|serao)\b/.test(clause)) &&
      !/\b(quanto|quantos|custa|custam|compraria|quisesse|poderia|se quiser)\b/.test(clause));
    const previous = i > 0 && messages[i - 1].role === 'assistant' ? clean(messages[i - 1].content) : '';
    const mentions = affirmative.flatMap(clause => [...clause.matchAll(new RegExp(`\\b${NUM}\\s+ingressos?\\b`, 'g'))]);
    if (mentions.length > 1) { quantity = null; continue; }
    const explicit = mentions[0];
    const shortAnswer = !/[?]/.test(text) && /quantos ingressos|qual (?:a )?quantidade/.test(previous)
      ? text.match(new RegExp(`^(?:no momento[, ]+)?(?:(?:vou querer|quero|serao|apenas|so) )?${NUM}(?:[.!]| mesmo| no pix| no cartao| por favor| pra mim| para mim)*$`)) : null;
    const solo = /quantos ingressos|qual (?:a )?quantidade|sozinho|sozinha/.test(previous) &&
      /^(?:(?:vou|irei) ir )?sozinh[oa](?: mesmo)?[.!]?$/.test(text);
    if (/entao seria (?:1|uma) inscricao, certo/.test(previous) && /^(?:sim|isso|isso mesmo|exato|correto)[.!]?$/.test(text)) quantity = 1;
    const correction = memory.quantityConfirmed ? text.match(new RegExp(`^(?:(?:na verdade|mudei de ideia)[, ]*)?(?:vou querer|quero|serao|mude para|altere para) ${NUM}[.!]?$`)) : null;
    const match = explicit ?? shortAnswer ?? correction;
    if (solo) quantity = 1;
    if (match) {
      const parsed = NUMBERS[match[1]] ?? Number(match[1]);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 100) quantity = parsed;
    }
  }
  return quantity;
}

/** Asking about Pix/card is not choosing it; only the customer can change it. */
export function confirmedPaymentMethod(messages: ChatMessage[], memory: SalesMemory): 'pix' | 'card' | null {
  let method = memory.paymentMethod ?? null;
  for (const message of messages) {
    if (message.role !== 'user') continue;
    for (const clause of clean(message.content).split(/[.!?;,\n]/)) {
      const methods = clause.match(/\b(?:pix|cartao)\b/g) ?? [];
      if (methods.length !== 1 || /\b(nao|como|quanto|aceita|posso|pode|se eu|talvez|caso)\b/.test(clause)) continue;
      if (/^\s*(?:no |pelo |via )?(?:pix|cartao)\s*$/.test(clause) ||
          /\b(?:vou pagar|prefiro|pagarei|quero|vou querer|vou comprar|pretendo comprar|pretendo pagar)\b/.test(clause)) method = methods[0] === 'pix' ? 'pix' : 'card';
    }
  }
  return method;
}

export function updateObjectionState(memory: SalesMemory, intent: string): SalesMemory {
  if (!memory.objection) return memory;
  if (intent === 'objection') return { ...memory, objectionStatus: 'active' };
  if (intent === 'payment_choice' || intent === 'payment_proof') {
    // Advancing is evidence of progress, not proof every doubt was resolved.
    return { ...memory, objectionStatus: 'historical' };
  }
  return memory;
}

export function qualificationQuestion(memory: SalesMemory): string | null {
  if (!memory.name) return 'Como você prefere ser chamado(a)?';
  if (!memory.profile) return 'Me conte um pouco sobre você: atua como empreendedor(a), empresário(a), gestor(a)/líder de equipe ou vendedor(a)?';
  if (!memory.niche) return 'Em que nicho você atua?';
  if (!memory.companyName) {
    const profile = clean(memory.profile ?? '');
    if (/empreend|empresari|don[oa]/.test(profile)) return 'Qual é o nome da sua empresa?';
    if (/gestor|gestora|lider|vendedor|vendedora/.test(profile)) return 'Qual é o nome da empresa onde você trabalha?';
    return 'Qual é o nome da empresa em que você atua?';
  }
  return null;
}

export function ticketPriceSentence(facts: EventSalesFacts): string {
  return priceOfferText(facts);
}

export function consultativeQuestion(memory: SalesMemory, stage?: string, facts?: EventSalesFacts): string {
  if (memory.commitment?.status === 'scheduled') return 'Ficou algum outro detalhe sobre o evento que você queira esclarecer?';
  if (stage === 'link_sent') return memory.paymentMethod === 'pix'
    ? 'Ficou alguma dúvida sobre o Pix ou dificuldade para concluir?'
    : 'Ficou alguma dúvida ou dificuldade para concluir pelo link que te enviei?';
  if (memory.eventOverviewShared) {
    if (!memory.goal && !memory.quantityConfirmed) return 'O que mais te interessa: vendas, liderança, gestão ou novas conexões?';
    // A buyer who already chose a quantity can proceed without a questionnaire.
    if (memory.quantityConfirmed && !memory.paymentMethod) return 'Para seguir com seus ingressos, prefere Pix ou cartão?';
    if (!memory.name) return 'Como você prefere ser chamado(a)?';
    if (!memory.niche) return 'Em que ramo você atua?';
    if (!memory.companyName) {
      const profile = clean(memory.profile ?? '');
      if (/empreend|empresari|don[oa]/.test(profile)) return 'Qual é o nome da sua empresa?';
      if (/gestor|gestora|lider|vendedor|vendedora/.test(profile)) return 'Qual é o nome da empresa onde você trabalha?';
      return 'E qual é o nome da empresa onde você atua?';
    }
    if (!memory.quantityConfirmed) return `${facts && !memory.pricesShared ? `${ticketPriceSentence(facts)} ` : ''}Quantos ingressos gostaria?`;
    if (!memory.paymentMethod) return 'Para seguir com seus ingressos, prefere Pix ou cartão?';
  }
  const qualification = qualificationQuestion(memory);
  if (qualification) return qualification;
  if (!memory.quantityConfirmed) return memory.goal
    ? `${facts && !memory.pricesShared ? `${ticketPriceSentence(facts)} ` : ''}Quantos ingressos você gostaria de garantir?`
    : 'O que você mais busca no evento: vendas, gestão, liderança ou novas conexões?';
  return 'Prefere pagar no Pix ou no cartão?';
}
