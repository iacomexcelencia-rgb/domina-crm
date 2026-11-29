import type { SupabaseClient } from '@supabase/supabase-js';
import { FABRICA_ACCOUNT_ID, isPaidTrafficFirstInbound, PAID_TRAFFIC_TAG } from '@/lib/contacts/origin-tags';
import type { EventSalesAgentDecision, EventSalesFacts, SalesConversationState } from './agent';
import { isEventCreativeRequest, isPurchaseOverview } from './dialogue';
import { PAID_QUALIFICATION_CHANNEL, PAID_QUALIFICATION_OPERATION } from './paid-qualification';
import type { SalesStage } from './policy';

const early = new Set<SalesStage>(['base', 'new_lead', 'conversation']);
const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();

const adOpenings = new Set([
  'ola tenho interesse e quero mais informacoes sobre o evento',
  'tenho interesse e quero mais informacoes sobre o evento',
  'ola tenho interesse no ingresso',
  'tenho interesse no ingresso',
]);
const adOpeningPrefix = (message: string) => [...adOpenings].find(opening =>
  message === opening || message.startsWith(opening + ' '));

export function paidStagePolicyEnabled(facts: Pick<EventSalesFacts, 'accountId' | 'operationId'>): boolean {
  return process.env.FABI_PAID_INTEREST_STAGE_VERSION === '2026-11-22' &&
    facts.accountId === FABRICA_ACCOUNT_ID && facts.operationId === PAID_QUALIFICATION_OPERATION;
}

export async function loadPaidStageOrigin(db: SupabaseClient, args: {
  facts: EventSalesFacts;
  channelId: string | null;
  contactId: string;
  conversationId: string;
  state: SalesConversationState;
}): Promise<boolean> {
  if (!paidStagePolicyEnabled(args.facts) || args.channelId !== PAID_QUALIFICATION_CHANNEL || !early.has(args.state.stage)) return false;
  if (args.state.memory.paidQualificationVersion === 1) return true;

  const tags = await db.from('contact_tags').select('tags!inner(name)').eq('contact_id', args.contactId)
    .eq('tags.account_id', FABRICA_ACCOUNT_ID).eq('tags.name', PAID_TRAFFIC_TAG).limit(1);
  if (tags.error) throw tags.error;
  if (tags.data?.length) return true;

  // Some click-to-chat entries have a provider preamble before the first
  // readable bubble. Use referral metadata from the preamble and recognize
  // the first readable ad text only; a later campaign reply isn't a new origin.
  const first = await db.from('messages').select('content_text,provider_payload')
    .eq('conversation_id', args.conversationId).eq('sender_type', 'customer')
    .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(4);
  if (first.error) throw first.error;
  for (const entry of first.data ?? []) {
    if (isPaidTrafficFirstInbound({ isFirstInbound: true, text: entry.content_text, raw: entry.provider_payload })) return true;
    if (entry.content_text?.trim()) return Boolean(adOpeningPrefix(normalize(entry.content_text)));
  }
  return false;
}

const logisticalQuestion = /\b(?:qual (?:e )?(?:o |a )?(?:valor|preco|data|dia|horario|local|endereco|programacao|tema)|quanto (?:custa|fica|sai)|que (?:dia|horas?)|ate quando|(?:onde|quando) (?:vai ser|sera|acontece|comeca|acontecera|e(?: o evento)?)|(?:quantos dias|quantas horas)|como (?:faco|posso) (?:pra|para) (?:participar|me inscrever|comprar)|(?:quem|quais) (?:vai palestrar|sao os palestrantes)|o que (?:vem|inclui|esta incluido)|tem (?:desconto|parcelamento|certificado|almoco))\b/;
const requestForDetail = /\b(?:me (?:manda|envia|passa|diz)|(?:mandar|enviar|ver|saber) (?:o |a |os )?)(?: (?:o|a|os))?\s*(?:programacao|horario|cronograma|endereco|valor|preco|palestrantes)\b/;
const directQuestion = /^(?:valor|preco|quanto|horario|local|data|programacao)$/;
const eventSubject = /\b(?:ingressos?|inscri(?:cao|coes)|palestrantes?|programacao|certificado|credenciamento|pix|parcelas?)\b/;
const statedInterest = /\b(?:tenho interesse(?: sim| em participar| em ir)?|quero (?:participar|ir|me inscrever)|vou (?:participar|me inscrever)|estou (?:pensando|avaliando) (?:em )?(?:ir|participar)|quero saber (?:mais )?sobre (?:vendas|gestao|lideranca|empreendedorismo|networking))\b/;
const onlyCourtesy = /^(?:(?:oi|ola|bom dia|boa tarde|boa noite|tudo bem|ok|certo|beleza|obrigado|obrigada|pode (?:mandar|enviar)|sim|claro)(?: |$))+$/;

export function paidInterestStage(args: {
  facts: EventSalesFacts; state: SalesConversationState; decision: EventSalesAgentDecision;
  inboundText: string; proposed: SalesStage | null;
}): SalesStage | null {
  const { facts, state, decision, inboundText, proposed } = args;
  if (!paidStagePolicyEnabled(facts) || !state.paidOriginForStage || !early.has(state.stage)) return proposed;
  const normalized = normalize(inboundText);
  // Exact copies are acquisition evidence, never proof of qualification.
  // A genuine question appended to the template is evaluated below.
  if (adOpenings.has(normalized)) return decision.handoff ? null : state.stage === 'conversation' ? null : 'conversation';
  if (proposed === 'disqualified' || proposed === 'payment_pending' || proposed === 'link_sent') return proposed;
  const prefill = adOpeningPrefix(normalized);
  const message = prefill ? normalized.slice(prefill.length + 1) : normalized;
  const goal = normalize(decision.memory?.goal ?? '');
  const goalInCurrentMessage = Boolean(goal && (` ${message} `).includes(` ${goal} `) &&
    !onlyCourtesy.test(goal) && !/^(?:evento|sergipe summit|mais informacoes|detalhes)$/.test(goal) &&
    !/^(?:sou|trabalho|atuo|minha (?:area|profissao))\b/.test(message));
  const explicitQuestion = logisticalQuestion.test(message) || requestForDetail.test(message) || directQuestion.test(message) ||
    (decision.intent === 'question' && inboundText.includes('?') && eventSubject.test(message)) ||
    isEventCreativeRequest(inboundText) || isPurchaseOverview(inboundText);
  const personalInterest = statedInterest.test(message) &&
    !/\bnao (?:tenho interesse|quero (?:participar|ir|me inscrever)|vou (?:participar|me inscrever))\b/.test(message);
  if (decision.handoff && decision.handoffReason !== 'discount') return null;
  if (explicitQuestion || personalInterest || goalInCurrentMessage || decision.handoffReason === 'discount') return 'interested';
  return state.stage === 'conversation' ? null : 'conversation';
}
