import type { SupabaseClient } from '@supabase/supabase-js';
import { FABRICA_ACCOUNT_ID, PAID_TRAFFIC_TAG, isPaidTrafficFirstInbound } from '@/lib/contacts/origin-tags';
import type { SalesMemory } from './memory';

export const PAID_QUALIFICATION_OPERATION = '58384ca9-a7e3-4953-91af-52747baafa31';
export const PAID_QUALIFICATION_CHANNEL = 'f1f4d673-9485-4cae-bab6-852ded669c11';

export function paidQualificationEnabled(): boolean {
  return process.env.FABI_PAID_QUALIFICATION_ENABLED === 'true' &&
    Number.isFinite(Date.parse(process.env.FABI_PAID_QUALIFICATION_FROM || ''));
}

export function usesPaidQualification(memory: SalesMemory): boolean {
  return paidQualificationEnabled() && memory.paidQualificationVersion === 1;
}

/** Server-owned enrollment; an old contact, campaign reply or human chat cannot restart. */
export function enrollPaidQualification(args: {
  accountId: string; operationId: string; channelId: string | null;
  contactCreatedAt: string; conversationCreatedAt: string; firstInboundAt: string;
  paidOrigin: boolean; hasOutbound: boolean; memory: SalesMemory; stage: string;
}): SalesMemory {
  if (!paidQualificationEnabled() || args.accountId !== FABRICA_ACCOUNT_ID ||
      args.operationId !== PAID_QUALIFICATION_OPERATION || args.channelId !== PAID_QUALIFICATION_CHANNEL) return args.memory;
  if (args.memory.paidQualificationVersion === 1) return args.memory;
  const cutoff = Date.parse(process.env.FABI_PAID_QUALIFICATION_FROM!);
  if (![args.contactCreatedAt, args.conversationCreatedAt, args.firstInboundAt]
    .every(at => Number.isFinite(Date.parse(at)) && Date.parse(at) >= cutoff)) return args.memory;
  if (!args.paidOrigin || args.hasOutbound || !['new_lead', 'conversation'].includes(args.stage) ||
      args.memory.introduced || args.memory.eventOverviewShared || args.memory.pricesShared ||
      args.memory.quantityConfirmed || args.memory.paymentMethod || args.memory.commitment) return args.memory;
  return { ...args.memory, paidQualificationVersion: 1, paidQualificationStartedAt: args.firstInboundAt };
}

export async function loadPaidQualificationMemory(db: SupabaseClient, args: {
  accountId: string; operationId: string; channelId: string | null; contactId: string;
  conversationId: string; contactCreatedAt: string; conversationCreatedAt: string;
  memory: SalesMemory; stage: string;
}): Promise<SalesMemory> {
  if (!paidQualificationEnabled() || args.memory.paidQualificationVersion === 1 ||
      args.accountId !== FABRICA_ACCOUNT_ID || args.operationId !== PAID_QUALIFICATION_OPERATION ||
      args.channelId !== PAID_QUALIFICATION_CHANNEL) return args.memory;
  const cutoff = Date.parse(process.env.FABI_PAID_QUALIFICATION_FROM!);
  if (![args.contactCreatedAt, args.conversationCreatedAt].every(at => Date.parse(at) >= cutoff)) return args.memory;
  const [first, outbound, tags] = await Promise.all([
    db.from('messages').select('created_at,content_text,provider_payload')
      .eq('conversation_id', args.conversationId).eq('sender_type', 'customer')
      .order('created_at', { ascending: true }).limit(1).maybeSingle(),
    db.from('messages').select('id', { count: 'exact', head: true })
      .eq('conversation_id', args.conversationId).neq('sender_type', 'customer'),
    db.from('contact_tags').select('tags!inner(name)').eq('contact_id', args.contactId)
      .eq('tags.account_id', args.accountId).eq('tags.name', PAID_TRAFFIC_TAG),
  ]);
  for (const result of [first, outbound, tags]) if (result.error) throw result.error;
  if (!first.data) return args.memory;
  return enrollPaidQualification({ ...args, firstInboundAt: first.data.created_at,
    hasOutbound: Boolean(outbound.count), paidOrigin: Boolean(tags.data?.length) ||
      isPaidTrafficFirstInbound({ isFirstInbound: true, text: first.data.content_text, raw: first.data.provider_payload }) });
}

/** Replaces only the behavioral brief in this cohort; approved offer facts stay canonical. */
export const PAID_QUALIFICATION_BRIEF = [
  'Novo contato de tráfego pago: na primeira procura genérica, inclusive um pedido amplo de detalhes ou informações do evento, acolha, apresente-se brevemente e parabenize de modo leve pelo interesse no Sergipe Summit. Faça apenas uma pergunta fácil sobre o tema que mais interessa (gestão, liderança, vendas ou empreendedorismo). Sem preço espontâneo, cartaz automático ou sequência de apresentação geral nessa abertura: não liste data, local, palestrantes e inclusões só porque pediu detalhes genéricos. Pedidos específicos de data/local/conteúdo são respondidos diretamente.',
  'Responda primeiro a qualquer pedido específico, inclusive na primeira mensagem. Se pedir preço, informe imediatamente a condição e o prazo aprovados, sem condicionar a respostas de qualificação. Quando a primeira mensagem pede somente preço, após informar os valores faça uma pergunta curta sobre o tema de interesse; se o tema já foi dado, pergunte a atuação ainda desconhecida. Pule essa pergunta se já quer comprar, pediu apenas a informação sem perguntas, está ocupado ou não quer se qualificar. Se pedir o cartaz, use information=creative. Se quiser comprar, facilite quantidade, método e pagamento; não intercale perguntas de perfil.',
  'Após conhecer o tema, explique brevemente algo concreto aprovado ligado a esse interesse e pergunte a profissão/papel se desconhecido. Depois conheça o nicho apenas se ainda não estiver explícito na profissão ou no histórico. Uma pergunta por turno, sem elogiar cada resposta. Registre tudo o que a pessoa contar junto, sem perguntar de novo. Não peça nome de empresa só para completar cadastro. Em profile e niche, prefira trechos literais curtos da fala; profissão com setor explícito pode preencher ambos com o mesmo trecho, por exemplo dentista. Não salve a frase inteira sobre interesses como nicho.',
  'Interesse, profissão e nicho são opcionais. Se não responder, mudar de assunto ou preferir só informações, atenda e avance pelo contexto, sem insistir. Não espere completar todos os campos para explicar valores quando ajudarem a decidir. Não pergunte se pode mandar o preço. Quando não faltar dúvida/qualificação útil, apresente a condição relevante e facilite a decisão com uma pergunta leve. Preenchimento do perfil é engajamento, não prova de intenção de compra.',
  'Preserve pausas, recusas, atendimento humano e retornos combinados. Não reinicie o roteiro em mensagens posteriores. Cartaz só por pedido explícito; information=overview não dispara imagem neste atendimento. Não afirme que um card foi enviado automaticamente.',
].join('\n');
