import type { ChatMessage } from '@/lib/ai/types';
import type { EventSalesFacts } from './agent';
import { approvedSalesFacts, consultativeQuestion, qualificationQuestion, type FactKey } from './grounding';
import type { SalesMemory } from './memory';
import { isPublishedGroupOfferQuestion, pixUnitPrice } from './pricing';

const clean = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** A single assistant turn may have several WhatsApp bubbles. */
export function previousAssistantTurn(messages: ChatMessage[]): string {
  let index = messages.length - 1;
  while (index >= 0 && messages[index].role === 'user') index--;
  const parts: string[] = [];
  while (index >= 0 && messages[index].role === 'assistant') parts.unshift(messages[index--].content);
  return parts.join(' ');
}

export function isInclusionsQuestion(text: string): boolean {
  return /inclu|direito|kit|coffee|certificado|almoco|beneficio|contempla|o que (?:mais )?vem|alimentacao/.test(clean(text));
}

/** A visitor asking about the event should get event information before qualification. */
export function isGeneralEventInfoRequest(text: string): boolean {
  const value = clean(text);
  return /\b(?:mais informacoes|informacoes sobre (?:o )?evento|saber mais|mais detalhes|me conte sobre (?:o )?evento|me fale sobre (?:o )?evento)\b/.test(value) &&
    !/\b(?:pix|cartao|pagamento|comprovante|desconto|preco|valor)\b/.test(value) &&
    !/\b(?:comprar|garantir)\b.*\bingressos?\b/.test(value);
}

/** A short "sim" only requests the details when it answers the event invitation. */
export function isEventInfoConsent(latest: string, previousAssistant: string): boolean {
  const answer = clean(latest).trim()
    .replace(/^(?:(?:oi|ola|bom dia|boa tarde|boa noite)(?:[,\s]+fabi)?[!.,?\s]*)+/, '')
    .trim().replace(/[.!?]+$/, '');
  const invitation = clean(previousAssistant);
  return /\bposso te (?:mandar|enviar) (?:os |mais )?(?:detalhes|informacoes)\b/.test(invitation)
    && /^(?:sim|claro|pode(?: mandar| enviar)?(?: sim)?|manda|me manda|envie|quero saber mais|quero os detalhes)(?:[,! ]+(?:pode mandar|pode enviar|por favor|quero sim|manda|me manda|os detalhes|mais informacoes))?$/.test(answer);
}

export function isEventCreativeRequest(text: string): boolean {
  return /\b(?:cartaz|criativo|flyer|imagem do evento|arte do evento)\b/.test(clean(text));
}

/** A general purchase-process question is not a request for the whole brochure. */
export function isPurchaseOverview(text: string): boolean {
  const value = clean(text);
  const questions = value.split(/[.!;\n]/).filter(part => part.includes('?'));
  const prefix = value.slice(0, value.lastIndexOf(questions[0] ?? value))
    .replace(/\b(?:oi|ola)\b/g, '')
    .replace(/\b(?:vi|vim pel[oa]|cheguei pel[oa]) (?:o |a )?(?:anuncio|propaganda)(?: do sergipe summit(?: 2027)?)?/g, '')
    .replace(/\b(?:eu )?(?:quero|vou querer|vou) (?:comprar |garantir )?(?:\d{1,3}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez) ingressos?(?: (?:para |pro |do )?(?:o )?sergipe summit(?: 2027)?)?(?: no (?:pix|cartao))?/g, '')
    .replace(/\b(?:e|por favor)\b/g, '').replace(/[\s,.!;]+/g, '');
  return !prefix && questions.length === 1 &&
    /^(?:(?:oi|ola|e|entao)[, ]*)?(?:como funciona|como (?:eu )?faco(?: para (?:comprar|garantir)(?: (?:o|meu|um) ingresso)?)?|como (?:posso )?comprar(?: (?:o|meu|um) ingresso)?)\s*\?$/.test(questions[0].trim());
}

/** Deterministic facts and payments; context-aware conversational transitions. */
export function composeConsultativeReply(args: {
  kind: 'question' | 'objection'; latest: string; messages: ChatMessage[];
  memory: SalesMemory; stage?: string; firstReply?: boolean;
  facts: EventSalesFacts; factKeys: FactKey[];
}): string | null {
  const { memory, stage, facts, messages, latest } = args;
  const name = memory.name?.split(/\s+/)[0];
  const vocative = name ? `, ${name}` : '';
  const text = clean(latest);
  const approved = approvedSalesFacts(facts);
  const previous = messages.filter(message => message.role === 'assistant').slice(-6).map(message => clean(message.content)).join(' ');
  const next = consultativeQuestion(memory, stage, facts);

  if (args.kind === 'objection') {
    // Ask what is actually blocking the decision. Never invent urgency,
    // discounts, financial returns or an answer to an unasked price question.
    if (/caro|preco|valor|investimento|orcamento|dinheiro|apertad/.test(text)) {
      if (/orcamento|sem dinheiro|nao (?:tenho|cabe|posso)|apertad/.test(text) || previous.includes('o que pesa mais')) {
        return `Entendo${vocative}. É importante que essa decisão caiba no seu orçamento.\n\nPrefere retomar em outro momento ou ainda quer esclarecer algo sobre o evento?`;
      }
      return `Entendo${vocative}.\n\nO que pesa mais para você hoje: o investimento ou a dúvida sobre o que o evento pode acrescentar ao seu trabalho?`;
    }
    if (/tempo|agenda|horario|dia inteiro|ocupad/.test(text)) {
      return `Entendo${vocative}. Vamos considerar sua disponibilidade.\n\nO que dificulta mais para você: a data ou o horário do evento?`;
    }
    if (/pensar|avaliar|decidir|nao sei ainda/.test(text)) {
      if (/prefere.*pix.*cartao|pix ou cartao|forma de pagamento/.test(previous)) {
        return `Claro${vocative}. Se a escolha entre Pix e cartão estiver pesando, posso explicar as opções e te ajudar a decidir com tranquilidade.\n\nO que você gostaria de comparar?`;
      }
      return `Claro${vocative}. Quero te ajudar a tomar uma boa decisão sobre o ingresso.\n\nO que ainda falta ficar claro para você?`;
    }
    return `Entendo${vocative}. Quero te ajudar a avaliar sem pressão.\n\nO que mais está pesando na sua decisão?`;
  }

  if (isPurchaseOverview(latest)) {
    const count = memory.quantityConfirmed && memory.quantity
      ? ` Anotei seu interesse em ${memory.quantity} ingresso${memory.quantity > 1 ? 's' : ''}.` : '';
    return `${args.firstReply ? 'Obrigada pelo contato! ' : ''}Posso te orientar na compra por aqui.${count}\n\n${next}`;
  }

  if (isEventCreativeRequest(latest)) {
    return `Claro${vocative}! Vou te enviar o cartaz do ${facts.name}. Se quiser conferir os detalhes com calma, a página oficial é ${facts.eventUrl}\n\nO que você gostaria de saber sobre o evento?`;
  }

  if (isGeneralEventInfoRequest(latest) || isEventInfoConsent(latest, previousAssistantTurn(messages))) {
    const schedule = approved.schedule;
    const topics = approved.topics;
    const speakers = approved.speakers;
    if (!schedule || !topics || !speakers) return null;
    return `Que bom ter você por aqui! ${schedule}\n\n${topics} ${speakers}\n\nVocê pode conhecer mais na página oficial: ${facts.eventUrl}\n\nO que mais te interessa: vendas, liderança, gestão ou as conexões que o evento proporciona?`;
  }

  if (isPublishedGroupOfferQuestion(latest, facts)) {
    if (memory.quantityConfirmed && memory.quantity) {
      const total = (pixUnitPrice(facts, memory.quantity) * memory.quantity).toFixed(2).replace('.', ',');
      return `${approved.price}\n\nPara ${memory.quantity} inscrições, o total no Pix fica R$ ${total}. Você prefere seguir no Pix ou no cartão?`;
    }
    return `${approved.price}\n\nQuantas inscrições você gostaria de garantir?`;
  }

  const keys = [...new Set(args.factKeys)].filter(key => approved[key]);
  // Prevent model over-selection from advertising prices/benefits unprompted.
  const priceAsked = /preco|valor|custa|custam|quanto|investimento|pix|cartao|desconto|condicao/.test(text);
  const includesAsked = isInclusionsQuestion(latest);
  const signals: Record<FactKey, boolean> = {
    price: priceAsked, inclusions: includesAsked,
    schedule: /onde|quando|data|horario|hora|comeca|termina|qual dia/.test(text),
    topics: /ensina|temas?|conteudo|aprender|serve|equipe|para mim|vale a pena|gestao|lideranca/.test(text),
    speakers: /palestrante|quem vai|quem fala|quem participa/.test(text),
    installments: /parcela|parcelamento|juros|vezes/.test(text),
  };
  const hasSignal = Object.values(signals).some(Boolean);
  const relevant = keys.filter(key => (!hasSignal || signals[key]) &&
    (key !== 'price' || priceAsked) && (key !== 'inclusions' || includesAsked));
  if (!relevant.length) return null; // Unknown facts still require a human.
  const ordered = relevant.sort((a, b) => {
    const score = (key: FactKey) => key === 'price' && priceAsked ? 2 : key === 'inclusions' && includesAsked ? 1 : 0;
    return score(b) - score(a);
  });
  const selected = ordered.slice(0, 2).map(key => approved[key]!);
  let question = next;
  if (relevant.includes('price') && approved.price && question.includes(approved.price)) {
    question = question.replace(approved.price, '').trim();
  }
  let bridge = '';
  if (!qualificationQuestion(memory) && stage !== 'link_sent' && stage !== 'payment_pending') {
    if (relevant.includes('schedule')) {
      question = 'Essa data e esse horário funcionam para você?';
    } else if (relevant.includes('topics') && /equipe|lider|gestor/.test(text) && !memory.goal) {
      question = 'Pensando na sua equipe, o que você mais gostaria de melhorar hoje?';
    } else if (relevant.includes('topics') && !memory.goal) {
      question = memory.niche
        ? `Pensando no seu trabalho com ${memory.niche}, o que você mais busca no evento?`
        : 'Qual desses temas tem mais a ver com o que você busca hoje?';
    } else if (memory.objectionStatus === 'active' && /valor|preco|caro|investimento/.test(clean(memory.objection ?? ''))) {
      question = 'Com essas informações, como você está vendo a possibilidade de participar?';
    } else if (previous.includes(clean(question))) {
      question = relevant.includes('price')
        ? 'Como esse investimento fica para você?'
        : 'Ficou algum ponto que você queira avaliar antes de decidir?';
    }
  }
  if (relevant.includes('topics') && /serve|para mim|vale a pena|adequad|equipe pequena/.test(text)) {
    bridge = `Vale olhar para o que você busca${vocative}. `;
  }
  if (args.firstReply) bridge = `Obrigada pelo contato! ${bridge}`;
  // Don't mechanically repeat a sales closing when the person is still asking
  // questions. Invite the next concern rather than restarting qualification.
  if (stage === 'link_sent' && previous.includes(clean(question))) {
    question = 'Quer que eu te ajude com mais algum ponto antes de continuar?';
  }
  return `${bridge}${selected.join('\n\n')}\n\n${question}`;
}
