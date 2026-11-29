import type { AiConfig, ChatMessage } from '@/lib/ai/types';
import { customerFacingReply, decideEventSalesReply, type EventSalesAgentDecision, type EventSalesFacts, type SalesConversationState } from './agent';
import { confirmedPaymentMethod, confirmedTicketQuantity, qualificationQuestion, updateObjectionState } from './grounding';
import { mergeSalesMemory, salesMemorySummary } from './memory';
import { splitEventSalesReply } from './messages';
import { decideSalesTransition, eventSalesSummary } from './policy';
import { isReminderDecline, planPurchaseCommitment } from './commitment';
import { isEventCreativeRequest, isEventInfoConsent } from './dialogue';
import { decideSemanticDialogue } from './semantic-dialogue';
import { isSs27BlackExpired, usesSs27PaymentPage } from './pricing';
import { paidInterestStage, paidStagePolicyEnabled } from './paid-stage';

/** Shared by live inbound and the simulator. No database or transport effects. */
export function isEventSalesOptOut(text: string | null) {
  if (text && /lembrete/i.test(text) && isReminderDecline(text)) return false;
  return Boolean(text && /\b(parar|pare|cancele|cancelar|descadastrar|remover|remova|n[aã]o\s+(?:quero|desejo)\s+(?:mais\s+)?(?:mensagens|receber)|n[aã]o\s+me\s+(?:mande|envie))\b/i.test(text));
}

type OperationFacts = {
  id?: string; account_id?: string;
  name: string; event_url: string; pix_url: string; card_url: string;
  pix_key?: string | null; pix_recipient_name?: string | null; card_quantity_selectable?: boolean;
  pix_price: number | string; card_price: number | string; knowledge_text: string; agent_brief: string;
};

export function eventSalesFacts(operation: OperationFacts): EventSalesFacts {
  return {
    accountId: operation.account_id, operationId: operation.id,
    name: operation.name, eventUrl: operation.event_url, pixUrl: operation.pix_url,
    cardUrl: operation.card_url, pixKey: operation.pix_key, pixRecipientName: operation.pix_recipient_name,
    cardQuantitySelectable: operation.card_quantity_selectable === true,
    pixPrice: Number(operation.pix_price), cardPrice: Number(operation.card_price),
    knowledgeText: operation.knowledge_text, agentBrief: operation.agent_brief,
  };
}

export async function resolveEventSalesDecision(args: {
  config: AiConfig; messages: ChatMessage[]; facts: EventSalesFacts;
  state: SalesConversationState; contentType: string; text: string | null;
}): Promise<EventSalesAgentDecision> {
  const base = { quantity: args.state.memory.quantity ?? null,
    paymentMethod: args.state.memory.paymentMethod ?? null, reply: '', handoff: false };
  if (isEventSalesOptOut(args.text)) return { ...base, intent: 'opt_out' };
  if (args.contentType !== 'text') {
    const proof = ['image', 'document'].includes(args.contentType) &&
      ['link_sent', 'payment_pending'].includes(args.state.stage);
    return { ...base, intent: proof ? 'payment_proof' : 'human_help', ...(!proof ? { handoffReason: 'uninterpreted_media' as const } : {}) };
  }
  const commitmentArgs = { text: args.text || '', memory: args.state.memory,
    now: new Date(args.state.now || Date.now()), knowledgeText: args.facts.knowledgeText };
  if (process.env.FABI_DIALOGUE_ENGINE === 'semantic') {
    const result = await decideSemanticDialogue(args);
    if (result.reminderAction === 'resume_now') {
      const resumed = planPurchaseCommitment({ ...commitmentArgs, semanticAction: 'resume_now' });
      return {...result,memory:{...result.memory,...(resumed ? {commitment:resumed.commitment} : {})}};
    }
    if (result.intent !== 'payment_later') return result;
    const planned = planPurchaseCommitment({ ...commitmentArgs, memory: result.memory ?? args.state.memory, force: true, semanticAction:result.reminderAction });
    if (!planned) return { ...result, intent: 'objection', handoff: false };
    return { ...result, reply: planned.reply, memory: { ...result.memory, commitment: planned.commitment } };
  }
  const planned = planPurchaseCommitment(commitmentArgs);
  if (planned) {
    const quantity = confirmedTicketQuantity(args.messages, args.state.memory);
    const paymentMethod = confirmedPaymentMethod(args.messages, args.state.memory);
    return { ...base, quantity, paymentMethod, intent: 'payment_later', reply: planned.reply,
      memory: { ...args.state.memory, ...(quantity ? { quantity, quantityConfirmed: true } : {}),
        ...(paymentMethod ? { paymentMethod } : {}), commitment: planned.commitment } };
  }
  const result = await decideEventSalesReply(args);
  if (result.intent === 'payment_later') {
    const fallback = planPurchaseCommitment({ ...commitmentArgs, force: true });
    if (!fallback) return { ...result, intent: 'objection', handoff: false,
      reply: `Claro${args.state.memory.name ? `, ${args.state.memory.name.split(/\s+/)[0]}` : ''}. Estou por aqui para te ajudar a decidir. O que você gostaria de esclarecer sobre os ingressos?` };
    return { ...result, handoff: false, reply: fallback.reply,
      memory: { ...result.memory, commitment: fallback.commitment } };
  }
  return result;
}

/** Predicts the card AFTER a successful delivery, never confirms a purchase. */
export function planEventSalesTurn(args: {
  decision: EventSalesAgentDecision; facts: EventSalesFacts;
  state: SalesConversationState; inboundText: string; previousAssistant?: string;
}) {
  const { decision: result, facts, state, inboundText } = args;
  if (result.ignoreAutomaticInput) return {
    memory: state.memory, summary: '', intent: result.intent,
    transition: { intent: result.intent, stage: null, handoff: false, suppressOutreach: false },
    targetStage: null, manualPayment: false, outgoing: { text: '', handoff: false },
    bubbles: [] as string[], sendCreative: false, scheduleFollowups: false,
  };
  const { intent, quantity } = result;
  const current = state.stage;
  const paymentMethod = result.paymentMethod ?? state.memory.paymentMethod ?? null;
  let wantsHandoff = result.handoff;
  const memory = updateObjectionState(mergeSalesMemory(state.memory, {
    ...result.memory, ...(quantity ? { quantity } : {}), ...(paymentMethod ? { paymentMethod } : {}),
  }), intent);
  if (memory.commitment && (['payment_proof','opt_out','not_interested'].includes(intent) ||
      (intent === 'payment_choice' && /\b(?:agora|hoje mesmo|mudei de ideia)\b/i.test(inboundText)))) {
    memory.commitment = { ...memory.commitment, status: 'completed' };
  }
  const pendingQualification = !usesSs27PaymentPage(facts) && result.dialogueEngine !== 'semantic' && current !== 'link_sent' && current !== 'payment_pending'
    && !memory.eventOverviewShared ? qualificationQuestion(memory) : null;
  const paymentReady = usesSs27PaymentPage(facts) || Boolean(quantity && paymentMethod && (paymentMethod === 'pix'
    ? !isSs27BlackExpired(facts) && facts.pixKey && facts.pixRecipientName : /^https:\/\//.test(facts.cardUrl) && (quantity === 1 || facts.cardQuantitySelectable)));
  const checkoutRequested = intent === 'payment_choice' || result.sendCardCheckout === true || result.sendPaymentPage === true;
  const manualPayment = Boolean(checkoutRequested && quantity && paymentMethod && !paymentReady && !pendingQualification);
  let stageIntent = result.sendCardCheckout ? 'payment_choice' as const : intent;
  if (checkoutRequested && (!paymentReady || pendingQualification)) {
    stageIntent = 'interested';
    if (manualPayment) wantsHandoff = true;
  }
  if (intent === 'payment_proof' && current !== 'link_sent' && current !== 'payment_pending') wantsHandoff = true;
  const transition = decideSalesTransition(stageIntent, current);
  if (intent === 'human_help' && result.handoffReason === 'discount' &&
      ['base', 'new_lead', 'conversation'].includes(current)) transition.stage = 'interested';
  if (intent === 'question' && memory.quantityConfirmed &&
      ['base', 'new_lead', 'conversation'].includes(current)) transition.stage = 'interested';
  transition.stage = paidInterestStage({facts,state,decision:result,inboundText,proposed:transition.stage});
  if (paidStagePolicyEnabled(facts) && !wantsHandoff && !transition.handoff &&
      !['link_sent', 'payment_pending', 'disqualified'].includes(transition.stage ?? '') &&
      ['base', 'new_lead', 'conversation'].includes(current) &&
      isEventInfoConsent(inboundText, args.previousAssistant ?? '')) {
    transition.stage = current === 'conversation' ? null : 'conversation';
  }
  if (manualPayment) memory.nextAction = 'Equipe: confirmar dados de pagamento para esta quantidade';
  else if (checkoutRequested && usesSs27PaymentPage(facts)) memory.nextAction = 'Página de pagamento enviada; esclarecer dúvidas e aguardar comprovante para conferência humana';
  else if (pendingQualification && intent === 'payment_choice') memory.nextAction = pendingQualification;
  else if (intent === 'payment_proof') memory.nextAction = 'Equipe: conferir pagamento';
  else if (checkoutRequested && quantity && paymentMethod) memory.nextAction = 'Aguardar comprovante e ajudar na conclusão do pagamento';
  else if (intent === 'payment_choice' && !quantity) memory.nextAction = 'Confirmar a quantidade de ingressos com o cliente';
  else if (intent === 'payment_choice' && !paymentMethod) memory.nextAction = 'Confirmar Pix ou cartão';
  else if (intent === 'other' || intent === 'human_help' || wantsHandoff) memory.nextAction = 'Equipe: continuar atendimento humano';
  else if (intent === 'not_interested' || intent === 'opt_out') memory.nextAction = 'Encerrar contato comercial';
  else if (current === 'link_sent' && !wantsHandoff) memory.nextAction = 'Esclarecer dúvidas e aguardar comprovante para verificação humana';
  if (result.handoffReason === 'discount') memory.nextAction = `Equipe: avaliar pedido de desconto${quantity ? ` para ${quantity} ingresso(s)` : ''}; não foi prometida condição especial`;
  if (result.handoffReason === 'uninterpreted_media') memory.nextAction = 'Equipe: interpretar arquivo recebido; não houve pedido explícito de atendimento humano';
  if (memory.commitment && !['completed','declined'].includes(memory.commitment.status)) {
    memory.nextAction = memory.commitment.status === 'scheduled' ? 'Aguardar a data combinada; não antecipar cobranças' : 'Aguardar definição ou aceite do lembrete; não insistir antes disso';
  }
  const targetStage = intent === 'payment_proof' && current !== 'link_sent' && current !== 'payment_pending'
    ? null : transition.stage;
  const outgoing = customerFacingReply({ ...result, paymentMethod,
    handoff: wantsHandoff || transition.handoff }, facts, { ...state, memory });
  const summary = salesMemorySummary(memory, eventSalesSummary({
    inboundText, intent, quantity: null, paymentMethod: null, handoff: wantsHandoff || transition.handoff,
  }).replace(result.handoffReason === 'uninterpreted_media' ? 'Pediu atendimento humano' : '\u0000', 'Arquivo recebido requer interpretação humana'));
  return {
    memory, summary, intent, transition, targetStage, manualPayment, outgoing,
    bubbles: intent === 'opt_out' ? [] : splitEventSalesReply(outgoing.text,{compact:result.dialogueEngine==='semantic'}),
    sendCreative: !outgoing.handoff && !['opt_out', 'not_interested', 'payment_proof', 'other', 'human_help'].includes(intent) &&
      (result.sendCreative === true || (result.dialogueEngine !== 'semantic' && isEventCreativeRequest(inboundText))),
    scheduleFollowups: !outgoing.handoff &&
      (!memory.commitment || memory.commitment.status === 'completed' || memory.commitment.status === 'scheduled') &&
      !['payment_proof', 'opt_out', 'not_interested', 'other'].includes(intent) && current !== 'payment_pending',
  };
}
