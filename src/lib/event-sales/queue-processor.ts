import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { handleEventSalesInbound } from './inbound';
import { HumanPauseError } from './human-pause';
import { loadAiConfig } from '@/lib/ai/config';
import { inboundRetryPolicy, providerCoolingDown } from './provider-capacity';
import { paidStagePolicyEnabled } from './paid-stage';
import { handoffEventSalesConversation } from './handoff';
import { isAutomaticEventSalesInput } from './automatic-input';

export const FABI_ACCOUNT_ID = '871ea986-9d9b-4d7b-a0f8-da44687a1de3';

interface InboundJob {
  status: string;
  id: string;
  account_id: string;
  operation_id: string;
  conversation_id: string;
  message_id: string;
  attempts: number;
  max_attempts: number;
  locked_by: string;
  created_at?: string;
}

export interface QueueTickResult {
  claimed: number;
  completed: number;
  cancelled: number;
  retried: number;
  escalated: number;
}

type AdminClient = ReturnType<typeof supabaseAdmin>;

async function escalate(db: AdminClient, job: InboundJob): Promise<void> {
  const { data: operation, error: operationError } = await db.from('event_sales_operations')
    .select('created_by, pipeline_id, stage_ids')
    .eq('id', job.operation_id).eq('account_id', FABI_ACCOUNT_ID).maybeSingle();
  if (operationError) throw operationError;
  if (!operation) return;

  // Conversations reference auth.users; deals.assigned_to references profiles.id.
  const { data: assigneeProfile, error: profileError } = await db.from('profiles')
    .select('id').eq('user_id', operation.created_by).eq('account_id', job.account_id).maybeSingle();
  if (profileError) throw profileError;

  const { data: inbound, error: inboundError } = await db.from('messages').select('created_at')
    .eq('id', job.message_id).eq('conversation_id', job.conversation_id).single();
  if (inboundError || !inbound) throw inboundError ?? new Error('Escalation source message not found');
  await handoffEventSalesConversation(db, {
    accountId: job.account_id, conversationId: job.conversation_id, inboundAt: inbound.created_at,
  }, { id: job.operation_id, created_by: operation.created_by }, 'automation_failure');

  const { data: conversation, error: conversationError } = await db.from('conversations')
    .select('contact_id').eq('id', job.conversation_id)
    .eq('account_id', FABI_ACCOUNT_ID).maybeSingle();
  if (conversationError) throw conversationError;
  if (conversation) {
    const { data: deal, error: dealError } = await db.from('deals')
      .select('id, event_sales_summary, stage_id, status')
      .eq('account_id', FABI_ACCOUNT_ID).eq('pipeline_id', operation.pipeline_id)
      .eq('contact_id', conversation.contact_id)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (dealError) throw dealError;
    if (deal?.status === 'open') {
      const stageIds = operation.stage_ids as Record<string, string>;
      const marker = 'Falha na resposta automática; equipe deve retomar';
      const summary = deal.event_sales_summary?.includes(marker) ? deal.event_sales_summary :
        `${deal.event_sales_summary ? `${deal.event_sales_summary} · ` : ''}${marker}`.slice(0, 1200);
      const { error: dealUpdateError } = await db.from('deals').update({
        ...(assigneeProfile?.id ? { assigned_to: assigneeProfile.id } : {}),
        event_sales_summary: summary,
        ...(deal.stage_id === stageIds.new_lead && stageIds.interested &&
          !paidStagePolicyEnabled({accountId:job.account_id,operationId:job.operation_id})
          ? { stage_id: stageIds.interested } : {}),
      }).eq('id', deal.id).eq('account_id', FABI_ACCOUNT_ID);
      if (dealUpdateError) throw dealUpdateError;
    }
  }

  const { error: escalationError } = await db.from('event_sales_inbound_jobs')
    .update({ escalated_at: new Date().toISOString() })
    .eq('id', job.id).eq('account_id', FABI_ACCOUNT_ID).eq('status', 'failed');
  if (escalationError) throw escalationError;
}

async function processJob(db: AdminClient, job: InboundJob): Promise<'completed' | 'cancelled' | 'escalated'> {
  const [{ data: message, error: messageError }, { data: conversation, error: conversationError }] = await Promise.all([
    db.from('messages').select('id, content_text, content_type, created_at, sender_type')
      .eq('id', job.message_id).eq('conversation_id', job.conversation_id).maybeSingle(),
    db.from('conversations').select('account_id, contact_id, whatsapp_config_id, user_id')
      .eq('id', job.conversation_id).eq('account_id', FABI_ACCOUNT_ID).maybeSingle(),
  ]);
  if (messageError || conversationError) throw messageError ?? conversationError;
  if (!message || !conversation || message.sender_type !== 'customer') {
    throw new Error('Inbound message or scoped conversation is missing');
  }

  const automaticInput = isAutomaticEventSalesInput(message.content_type, message.content_text);
  if (!automaticInput && Date.now() - Date.parse(message.created_at) >= 24 * 60 * 60_000) {
    const { error } = await db.from('event_sales_inbound_jobs').update({
      status: 'failed', last_error: 'Message is outside the WhatsApp reply window',
      completed_at: new Date().toISOString(), locked_at: null, locked_by: null,
    }).eq('id', job.id).eq('account_id', FABI_ACCOUNT_ID)
      .eq('locked_by', job.locked_by).eq('status', 'processing');
    if (error) throw error;
    await escalate(db, job);
    return 'escalated';
  }

  const handled = automaticInput || await handleEventSalesInbound({
    accountId: FABI_ACCOUNT_ID,
    whatsappConfigId: conversation.whatsapp_config_id,
    contactId: conversation.contact_id,
    conversationId: job.conversation_id,
    ownerUserId: conversation.user_id,
    text: message.content_text,
    contentType: message.content_type,
    inboundAt: message.created_at,
  }, { jobId: job.id });
  const status = handled ? 'completed' : 'cancelled';
  const { data: updated, error } = await db.from('event_sales_inbound_jobs').update({
    status, locked_at: null, locked_by: null,
    completed_at: new Date().toISOString(), last_error: null,
  }).eq('id', job.id).eq('account_id', FABI_ACCOUNT_ID)
    .eq('locked_by', job.locked_by).eq('status', 'processing')
    .select('id').maybeSingle();
  if (error) throw error;
  if (!updated) return 'cancelled'; // A human takeover can revoke the lease while AI is generating.
  return status;
}

async function failJob(db: AdminClient, job: InboundJob, cause: unknown): Promise<'retried' | 'escalated'> {
  if (cause instanceof HumanPauseError) {
    const { error } = await db.from('event_sales_inbound_jobs').update({
      status: 'queued', available_at: cause.until, attempts: Math.max(0, job.attempts - 1),
      prepared_reply: null, locked_at: null, locked_by: null, last_error: 'human_pause',
    }).eq('id', job.id).eq('account_id', FABI_ACCOUNT_ID).eq('locked_by', job.locked_by).eq('status', 'processing');
    if (error) throw error;
    return 'retried';
  }
  const { reason, terminal, delayMs, attempts } = inboundRetryPolicy(cause, job);
  const { data: updated, error } = await db.from('event_sales_inbound_jobs').update({
    status: terminal ? 'failed' : 'queued', last_error: reason, attempts,
    available_at: new Date(Date.now() + delayMs).toISOString(),
    locked_at: null, locked_by: null,
  }).eq('id', job.id).eq('account_id', FABI_ACCOUNT_ID)
    .eq('locked_by', job.locked_by).eq('status', 'processing')
    .select('id').maybeSingle();
  if (error) throw error;
  if (!updated) throw new Error('Inbound job lease was lost while recording failure');
  console.error('[fabi-inbound] processing failed', {
    jobId: job.id, attempt: job.attempts, terminal,
    reason: reason.slice(0, 200),
  });
  if (terminal) await escalate(db, job);
  return terminal ? 'escalated' : 'retried';
}

async function scanUnescalatedFailures(db: AdminClient): Promise<void> {
  const { data, error } = await db.from('event_sales_inbound_jobs')
    .select('id, account_id, operation_id, conversation_id, message_id, attempts, max_attempts, locked_by')
    .eq('account_id', FABI_ACCOUNT_ID).eq('status', 'failed')
    .is('escalated_at', null).limit(10);
  if (error) throw error;
  for (const job of data ?? []) {
    try {
      await escalate(db, job as InboundJob);
    } catch (cause) {
      // Keep the failed item pending for handoff reconciliation; never replay it.
      // One broken handoff must not prevent independent conversations being claimed.
      const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : 'unknown';
      console.error('[fabi-inbound] handoff reconciliation deferred', { jobId: job.id, code });
    }
  }
}

export async function processEventSalesQueueTick(slots = 3): Promise<QueueTickResult> {
  if (!Number.isInteger(slots) || slots < 1 || slots > 3) throw new Error('Invalid queue slot count');
  const db = supabaseAdmin();
  const result: QueueTickResult = { claimed: 0, completed: 0, cancelled: 0, retried: 0, escalated: 0 };
  await scanUnescalatedFailures(db);
  if (await providerCoolingDown(db, FABI_ACCOUNT_ID)) return result;
  const config = await loadAiConfig(db, FABI_ACCOUNT_ID);
  // The free Groq key should not receive three simultaneous requests per tick.
  // The existing DB lease cap still protects overlapping ticks and conversations.
  const concurrency = config?.provider === 'groq' ? 1 : slots;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    const workerId = `fabi-http-${randomUUID()}`;
    const { data, error } = await db.rpc('claim_event_sales_inbound_job', {
      p_account_id: FABI_ACCOUNT_ID, p_worker_id: workerId,
    });
    if (error) throw error;
    const job = (data as InboundJob[] | null)?.[0];
    if (!job || job.status !== 'processing') return;
    result.claimed += 1;
    try {
      const outcome = await processJob(db, job);
      result[outcome] += 1;
    } catch (cause) {
      const outcome = await failJob(db, job, cause);
      result[outcome] += 1;
    }
  }));
  return result;
}
