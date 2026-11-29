import { loadAiConfig } from '@/lib/ai/config';
import { buildEventSalesContext } from './context';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { sendMessageToConversation } from '@/lib/whatsapp/send-message';
import { isAccountFeatureEnabled } from '@/lib/product-access/runtime';
import type { EventSalesAgentDecision } from './agent';
import type { SalesStage } from './policy';
import { memoryWithKnownContactName, parseSalesMemory, salesMemorySummary } from './memory';
import { eventSalesFacts, isEventSalesOptOut, planEventSalesTurn, resolveEventSalesDecision } from './turn';
import { checkHumanTurn, HumanPauseError } from './human-pause';
import { eventSalesDealFields } from './deal-fields';
import { isAutomaticEventSalesInput } from './automatic-input';
import { suppressBaseInviteOnReply } from './base-outreach';
import { loadPaidQualificationMemory } from './paid-qualification';
import { loadPaidStageOrigin, paidStagePolicyEnabled } from './paid-stage';
import { previousAssistantTurn } from './dialogue';
import { handoffEventSalesConversation } from './handoff';

interface EventSalesInbound {
  accountId: string;
  whatsappConfigId: string | null;
  contactId: string;
  conversationId: string;
  ownerUserId: string;
  text: string | null;
  contentType: string;
  inboundAt: string;
}

interface PreparedReply {
  handoffAck?: boolean;
  bubbles: string[];
  sendCreative?: boolean;
  expiresAt: string;
  dealId: string | null;
  expectedStageId: string | null;
  targetStageId: string | null;
  scheduleFollowups: boolean;
  sourceInboundAt: string;
  operationId: string;
}

async function hasNewerCustomerMessage(db: ReturnType<typeof supabaseAdmin>, conversationId: string, sourceAt: string) {
  const { count, error } = await db.from('messages')
    .select('id', { count: 'exact', head: true }).eq('conversation_id', conversationId)
    .eq('sender_type', 'customer').gt('created_at', sourceAt)
    .not('content_type', 'in', '(reaction,protocol,system)')
    .or('content_type.not.in.(text,unknown),content_text.neq.""');
  if (error) throw error;
  return Boolean(count);
}

async function queuePreparedReply(
  db: ReturnType<typeof supabaseAdmin>, input: EventSalesInbound,
  reply: PreparedReply, jobId?: string,
) {
  if (!(await checkHumanTurn(db, input.accountId, input.conversationId, reply.sourceInboundAt))) return;
  if (await hasNewerCustomerMessage(db, input.conversationId, reply.sourceInboundAt)) return;
  if (Date.parse(reply.expiresAt) <= Date.now()) {
    throw new Error('Prepared response expired before it could be queued');
  }
  for (const [index, contentText] of reply.bubbles.entries()) {
    if (jobId) {
      const { data: existing, error } = await db.from('mirror_outbound_jobs')
        .select('id').eq('event_sales_inbound_job_id', jobId)
        .eq('event_sales_bubble_index', index).maybeSingle();
      if (error) throw error;
      if (existing) continue;
    }
    const finalBubble = index === reply.bubbles.length - 1 && !reply.sendCreative;
    await sendMessageToConversation(db, input.accountId, {
      conversationId: input.conversationId,
      messageType: 'text', contentText,
      eventSalesOperationId: reply.operationId,
      eventSalesHandoffAck: reply.handoffAck,
      eventSalesExpiresAt: reply.expiresAt,
      eventSalesDealId: finalBubble ? reply.dealId || undefined : undefined,
      eventSalesExpectedStageId: finalBubble ? reply.expectedStageId || undefined : undefined,
      eventSalesTargetStageId: finalBubble ? reply.targetStageId || undefined : undefined,
      eventSalesSourceInboundAt: reply.sourceInboundAt,
      eventSalesScheduleFollowups: finalBubble && reply.scheduleFollowups,
      eventSalesInboundJobId: jobId,
      eventSalesBubbleIndex: jobId ? index : undefined,
    });
  }
  if (reply.sendCreative) {
    const index = reply.bubbles.length;
    if (jobId) {
      const { data: existing, error } = await db.from('mirror_outbound_jobs')
        .select('id').eq('event_sales_inbound_job_id', jobId)
        .eq('event_sales_bubble_index', index).maybeSingle();
      if (error) throw error;
      if (existing) return;
    }
    const site = new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://dominacrm.vercel.app');
    if (site.protocol !== 'https:') throw new Error('Secure event creative URL required');
    await sendMessageToConversation(db, input.accountId, {
      conversationId: input.conversationId,
      messageType: 'image', contentText: 'Cartaz do Sergipe Summit 2027',
      mediaUrl: `${site.origin}/events/sergipe-summit-2027.jpeg`,
      mediaMimeType: 'image/jpeg',
      eventSalesOperationId: reply.operationId,
      eventSalesHandoffAck: reply.handoffAck,
      eventSalesExpiresAt: reply.expiresAt,
      eventSalesDealId: reply.dealId || undefined,
      eventSalesExpectedStageId: reply.expectedStageId || undefined,
      eventSalesTargetStageId: reply.targetStageId || undefined,
      eventSalesSourceInboundAt: reply.sourceInboundAt,
      eventSalesScheduleFollowups: reply.scheduleFollowups,
      eventSalesInboundJobId: jobId,
      eventSalesBubbleIndex: jobId ? index : undefined,
    });
  }
}

/** Returns true only when this channel belongs to an active event operation. */
export async function handleEventSalesInbound(
  input: EventSalesInbound, options: { jobId?: string } = {},
): Promise<boolean> {
  if (!input.whatsappConfigId) return false;
  const db = supabaseAdmin();
  const { data: operation, error } = await db.from('event_sales_operations')
    .select('*')
    .eq('account_id', input.accountId)
    .eq('whatsapp_config_id', input.whatsappConfigId)
    .eq('status', 'running')
    .maybeSingle();
  if (error) throw error;
  if (!operation) return false;
  try {
    await suppressBaseInviteOnReply(db, input);
  } catch (error) {
    // A campaign bookkeeping error must not delay or suppress customer support.
    console.error('[event-sales] base invite suppression failed', error instanceof Error ? error.message : 'unknown');
  }
  if (input.accountId === '871ea986-9d9b-4d7b-a0f8-da44687a1de3' &&
    isAutomaticEventSalesInput(input.contentType, input.text)) return true;
  if (input.accountId === '871ea986-9d9b-4d7b-a0f8-da44687a1de3' &&
      operation.ai_enabled && operation.async_inbound_enabled && !options.jobId) return true;
  if (!(await checkHumanTurn(db, input.accountId, input.conversationId, input.inboundAt))) return true;
  if (options.jobId) {
    const { data: saved, error: savedError } = await db.from('event_sales_inbound_jobs')
      .select('prepared_reply').eq('id', options.jobId).eq('account_id', input.accountId)
      .eq('conversation_id', input.conversationId).maybeSingle();
    if (savedError || !saved) throw savedError ?? new Error('Inbound job not found');
    if (saved.prepared_reply) {
      await queuePreparedReply(db, input, saved.prepared_reply as PreparedReply, options.jobId);
      return true;
    }
  }
  // Campaign audience controls outbound messages only. Every inbound lead on
  // the selected channel can receive event support while the agent is active.

  const { data: existingRecipient } = await db.from('event_sales_recipients')
    .select('id')
    .eq('operation_id', operation.id)
    .eq('contact_id', input.contactId)
    .maybeSingle();

  const optedOut = isEventSalesOptOut(input.text);
  if (optedOut) {
    await db.from('event_sales_opt_outs').upsert({
      account_id: input.accountId,
      contact_id: input.contactId,
      reason: 'requested_in_conversation',
    });
    if (existingRecipient) {
      await db.from('event_sales_recipients')
        .update({ status: 'opted_out' }).eq('id', existingRecipient.id);
    }
  }

  const stages = operation.stage_ids as Partial<Record<SalesStage, string>>;
  const { data: contact, error: contactError } = await db.from('contacts').select('name, created_at')
    .eq('id', input.contactId).eq('account_id', input.accountId).single();
  if (contactError) throw contactError;
  const { data: deal, error: dealError } = await db.from('deals')
    .select('id, stage_id, status, conversation_id, event_sales_context')
    .eq('account_id', input.accountId)
    .eq('pipeline_id', operation.pipeline_id)
    .eq('contact_id', input.contactId)
    .order('created_at', { ascending: false })
    .limit(1).maybeSingle();
  if (dealError) throw dealError;
  let dealId: string | null = deal?.id ?? null;
  let previousMemory = memoryWithKnownContactName(
    parseSalesMemory(deal?.event_sales_context), contact?.name,
  );
  if (!operation.ai_enabled && !optedOut) return true;
  const { data: conversation } = await db.from('conversations')
    .select('assigned_agent_id, ai_autoreply_disabled, ai_reply_count, created_at')
    .eq('id', input.conversationId).eq('account_id', input.accountId).maybeSingle();
  if (!conversation || conversation.assigned_agent_id || conversation.ai_autoreply_disabled) {
    return true;
  }

  let result: EventSalesAgentDecision = { intent: optedOut ? 'opt_out' : 'question',
    reply: '', quantity: previousMemory.quantity ?? null,
    paymentMethod: previousMemory.paymentMethod ?? null, handoff: false };
  let firstReply = !previousMemory.introduced;
  const facts = eventSalesFacts(operation);
  // Keep the atomic claim/idempotency counter without imposing the generic
  // draft bot's per-conversation reply cap on a live sales conversation.
  const replyLimit = 2147483647;

  if ((deal?.status === 'won' || deal?.status === 'lost') && !optedOut) return true;
  const current = (Object.entries(stages).find(([, id]) => id === deal?.stage_id)?.[0]
    ?? 'new_lead') as SalesStage;
  let paidOriginForStage = false;
  let previousAssistant = '';

  if (!optedOut && operation.ai_enabled) {
    if (!(await isAccountFeatureEnabled(db, input.accountId, 'agents'))) {
      if (options.jobId) throw new Error('AI agent access is not available for this account');
      return true;
    }
    const config = await loadAiConfig(db, input.accountId);
    if (!config) {
      if (options.jobId) throw new Error('AI configuration is missing');
      return true;
    }

      try {
        previousMemory = await loadPaidQualificationMemory(db, {
          accountId: input.accountId, operationId: operation.id, channelId: input.whatsappConfigId,
          contactId: input.contactId, conversationId: input.conversationId,
          contactCreatedAt: contact.created_at, conversationCreatedAt: conversation.created_at,
          memory: previousMemory, stage: current,
        });
        const messages = await buildEventSalesContext(db, input.conversationId);
        previousAssistant = previousAssistantTurn(messages);
        firstReply = !previousMemory.introduced &&
          !messages.some((message) => message.role === 'assistant' && /\b(?:Lexa|Fabi)\b/i.test(message.content));
        paidOriginForStage = await loadPaidStageOrigin(db, {
          facts, channelId: input.whatsappConfigId, contactId: input.contactId, conversationId: input.conversationId,
          state: {memory:previousMemory,stage:current,firstReply},
        });
        result = await resolveEventSalesDecision({
          config,
          messages,
          facts,
          text: input.text, contentType: input.contentType,
          state: { memory: previousMemory, stage: current, firstReply, now: input.inboundAt },
        });
        // A semantic service-notice decision must not create an outbound turn,
        // qualify the contact, advance a stage or schedule follow-ups.
        if (result.ignoreAutomaticInput) return true;
        if (await hasNewerCustomerMessage(db, input.conversationId, input.inboundAt)) return true;
        if (!(await checkHumanTurn(db, input.accountId, input.conversationId, input.inboundAt))) return true;
      } catch (decisionError) {
        if (decisionError instanceof HumanPauseError && !options.jobId) return true;
        console.error('[event-sales] AI decision failed', decisionError);
        if (options.jobId) throw decisionError;
        await handoffEventSalesConversation(db, input, operation, 'automation_failure');
        if (dealId) await db.from('deals').update({
          assigned_to: operation.created_by,
          ...(stages.interested && !paidStagePolicyEnabled(facts) && !['payment_pending', 'purchased'].includes(current)
            ? { stage_id: stages.interested } : {}),
          event_sales_summary: salesMemorySummary(previousMemory, 'Falha na IA · equipe precisa continuar o atendimento'),
        }).eq('id', dealId).eq('account_id', input.accountId);
        return true;
      }
  }

  if (!(await checkHumanTurn(db, input.accountId, input.conversationId, input.inboundAt))) return true;
  // Only a personal response counts as lead activity; service notices stop above.
  const { error: cancelError } = await db.from('event_sales_followups').update({ status: 'cancelled' })
    .eq('operation_id', operation.id).eq('conversation_id', input.conversationId)
    .is('reminder_key', null).in('status', ['pending', 'sending', 'queued']);
  if (cancelError) throw cancelError;
  if (existingRecipient && !optedOut) {
    await db.from('event_sales_recipients').update({ status: 'replied' })
      .eq('id', existingRecipient.id).in('status', ['pending', 'sending', 'queued', 'sent', 'no_response']);
  }
  if (deal && !deal.conversation_id) {
    await db.from('deals').update({ conversation_id: input.conversationId })
      .eq('id', deal.id).eq('account_id', input.accountId).is('conversation_id', null);
  }
  if (!deal && stages.new_lead && !optedOut) {
    const { data: created, error: createError } = await db.from('deals').insert({
      account_id: input.accountId, user_id: input.ownerUserId, pipeline_id: operation.pipeline_id,
      stage_id: stages.new_lead, contact_id: input.contactId, conversation_id: input.conversationId,
      title: eventSalesDealFields({}, facts, contact?.name).title || 'Contato — nome a confirmar',
      value: 0, currency: 'BRL', status: 'open',
    }).select('id').single();
    if (createError) throw createError;
    dealId = created?.id ?? null;
  }
  const plan = planEventSalesTurn({ decision: result, facts,
    state: { memory: previousMemory, stage: current, firstReply, paidOriginForStage },
    inboundText: input.text || `[${input.contentType}]`, previousAssistant });
  const { memory, intent, manualPayment, outgoing, transition: decision } = plan;
  if (intent === 'opt_out' || intent === 'not_interested') {
    await db.from('event_sales_opt_outs').upsert({
      account_id: input.accountId,
      contact_id: input.contactId,
      reason: intent,
    });
    if (existingRecipient) {
      await db.from('event_sales_recipients')
        .update({ status: 'opted_out' }).eq('id', existingRecipient.id);
    }
  }

  const targetStageId = plan.targetStage ? stages[plan.targetStage] : null;
  if (dealId) {
    const { error: updateError } = await db.from('deals').update({
      ...(eventSalesDealFields(memory, facts, contact?.name).title
        ? { title: eventSalesDealFields(memory, facts, contact?.name).title } : {}),
      // The account-scoped database trigger writes deal_financials atomically;
      // deals.value stays masked so operational agents never gain financial access.
      event_sales_context: memory,
      event_sales_summary: plan.summary,
    }).eq('id', dealId).eq('account_id', input.accountId).eq('status', 'open');
    if (updateError) throw updateError;
  }
  if (['payment_proof', 'opt_out', 'not_interested'].includes(intent) || memory.commitment?.status === 'declined') {
    const { error: reminderError } = await db.from('event_sales_followups')
      .update({ status: 'cancelled', error_message: 'commitment_changed', claim_token: null, claimed_at: null })
      .eq('account_id', input.accountId).eq('operation_id', operation.id).eq('conversation_id', input.conversationId)
      .not('reminder_key', 'is', null).in('status', ['pending', 'sending', 'queued']);
    if (reminderError) throw reminderError;
  }
  if (dealId && manualPayment && stages.interested) {
    // A missing payment method must be visible to the team even if the
    // acknowledgement fails to send; quantity alone is not a handoff.
    await db.from('deals').update({ stage_id: stages.interested, assigned_to: operation.created_by })
      .eq('id', dealId).eq('account_id', input.accountId).eq('status', 'open');
  }
  if (dealId && targetStageId && decision.stage === 'disqualified') {
    await db.from('deals').update({
      stage_id: targetStageId,
      status: 'lost',
    }).eq('id', dealId).eq('account_id', input.accountId);
  }
  if (dealId && targetStageId && decision.stage === 'payment_pending') {
    // A received document must enter the human-verification queue even if the
    // acknowledgement cannot be sent. It never confirms a payment.
    await db.from('deals').update({ stage_id: targetStageId })
      .eq('id', dealId).eq('account_id', input.accountId).eq('status', 'open');
  }

  if (!operation.ai_enabled && optedOut) return true;
  if (intent === 'opt_out') return true;
  if (outgoing.handoff) {
    // Persist the handoff even if the outgoing acknowledgement fails.
    const transferred = await handoffEventSalesConversation(db, input, operation,
      intent === 'payment_proof' ? 'payment_review' : 'team_support');
    if (!transferred) {
      await checkHumanTurn(db, input.accountId, input.conversationId, input.inboundAt);
      return true;
    }
  }
  const inboundAtMs = Date.parse(input.inboundAt);
  const replyExpiresAt = Number.isFinite(inboundAtMs)
    ? Math.min(Date.now() + 15 * 60_000, inboundAtMs + 24 * 60 * 60_000)
    : 0;
  if (replyExpiresAt <= Date.now()) return true;
  const { data: claimed, error: claimError } = await db.rpc('claim_ai_reply_slot', {
    conversation_id: input.conversationId,
    max_replies: replyLimit,
  });
  if (claimError || claimed !== true) {
    if (options.jobId) throw claimError ?? new Error('AI reply slot not available');
    return true;
  }
  const prepared: PreparedReply = {
    handoffAck: outgoing.handoff,
    bubbles: plan.bubbles,
    sendCreative: plan.sendCreative,
    expiresAt: new Date(replyExpiresAt).toISOString(),
    dealId,
    expectedStageId: deal?.stage_id || stages.new_lead || null,
    targetStageId: decision.stage !== 'payment_pending' && decision.stage !== 'disqualified'
      ? targetStageId || null : null,
    sourceInboundAt: input.inboundAt,
    operationId: operation.id,
    scheduleFollowups: Boolean(dealId && plan.scheduleFollowups),
  };
  if (options.jobId) {
    const { error: planError } = await db.from('event_sales_inbound_jobs')
      .update({ prepared_reply: prepared }).eq('id', options.jobId)
      .eq('account_id', input.accountId).eq('status', 'processing');
    if (planError) throw planError;
  }
  await queuePreparedReply(db, input, prepared, options.jobId);
  return true;
}
