import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { handleEventSalesInbound } from '../../src/lib/event-sales/inbound';
import { handoffEventSalesConversation } from '../../src/lib/event-sales/handoff';
import { isAutomaticEventSalesInput } from '../../src/lib/event-sales/automatic-input';

const accountId = '871ea986-9d9b-4d7b-a0f8-da44687a1de3';
const enabled = process.env.EVENT_SALES_INBOUND_WORKER_ENABLED === 'true';
if (!enabled) {
  console.log('[fabi-inbound] disabled');
  process.exit(0);
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key || !process.env.ENCRYPTION_KEY) {
  throw new Error('Supabase and encryption settings are required');
}
if (new URL(url).hostname !== 'vjzoxwufoaubofcdkauh.supabase.co') {
  throw new Error('Unexpected Supabase project for Fabi inbound worker');
}
process.env.AI_REQUEST_TIMEOUT_MS ||= '20000';
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const workerId = `fabi-inbound-${randomUUID()}`;
const concurrency = 3;
let stopping = false;
process.on('SIGTERM', () => { stopping = true; });
process.on('SIGINT', () => { stopping = true; });

interface InboundJob {
  id: string;
  account_id: string;
  operation_id: string;
  conversation_id: string;
  message_id: string;
  attempts: number;
  max_attempts: number;
  locked_by: string;
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function escalate(job: InboundJob) {
  const { data: operation } = await db.from('event_sales_operations')
    .select('created_by, pipeline_id, stage_ids')
    .eq('id', job.operation_id).eq('account_id', accountId).maybeSingle();
  if (!operation) return;
  const { data: inbound, error: inboundError } = await db.from('messages').select('created_at')
    .eq('id', job.message_id).eq('conversation_id', job.conversation_id).single();
  if (inboundError || !inbound) throw inboundError ?? new Error('Escalation source message not found');
  await handoffEventSalesConversation(db, {
    accountId, conversationId: job.conversation_id, inboundAt: inbound.created_at,
  }, { id: job.operation_id, created_by: operation.created_by }, 'automation_failure');
  const { data: conversation } = await db.from('conversations')
    .select('contact_id').eq('id', job.conversation_id).eq('account_id', accountId).maybeSingle();
  if (conversation) {
    const { data: deal } = await db.from('deals')
      .select('id, event_sales_summary, stage_id, status')
      .eq('account_id', accountId).eq('pipeline_id', operation.pipeline_id)
      .eq('contact_id', conversation.contact_id)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (deal && deal.status === 'open') {
      const summary = `${deal.event_sales_summary ? `${deal.event_sales_summary} · ` : ''}Falha na resposta automática; equipe deve retomar`.slice(0, 1200);
      await db.from('deals').update({
        assigned_to: operation.created_by,
        event_sales_summary: summary,
        ...(deal.stage_id === (operation.stage_ids as Record<string, string>).new_lead
          ? { stage_id: (operation.stage_ids as Record<string, string>).interested } : {}),
      }).eq('id', deal.id).eq('account_id', accountId);
    }
  }
  await db.from('event_sales_inbound_jobs').update({ escalated_at: new Date().toISOString() })
    .eq('id', job.id).eq('account_id', accountId).eq('status', 'failed');
}

async function processJob(job: InboundJob) {
  const [{ data: message, error: messageError }, { data: conversation, error: conversationError }] = await Promise.all([
    db.from('messages').select('id, content_text, content_type, created_at, sender_type')
      .eq('id', job.message_id).eq('conversation_id', job.conversation_id).maybeSingle(),
    db.from('conversations').select('account_id, contact_id, whatsapp_config_id, user_id')
      .eq('id', job.conversation_id).eq('account_id', accountId).maybeSingle(),
  ]);
  if (messageError || conversationError) throw messageError ?? conversationError;
  if (!message || !conversation || message.sender_type !== 'customer') {
    throw new Error('Inbound message or scoped conversation is missing');
  }
  const automaticInput = isAutomaticEventSalesInput(message.content_type, message.content_text);
  if (!automaticInput && Date.now() - Date.parse(message.created_at) >= 24 * 60 * 60_000) {
    await db.from('event_sales_inbound_jobs').update({
      status: 'failed', last_error: 'Message is outside the WhatsApp reply window',
      completed_at: new Date().toISOString(),
    })
      .eq('id', job.id).eq('account_id', accountId).eq('locked_by', job.locked_by);
    await escalate(job);
    return;
  }
  const handled = automaticInput || await handleEventSalesInbound({
    accountId,
    whatsappConfigId: conversation.whatsapp_config_id,
    contactId: conversation.contact_id,
    conversationId: job.conversation_id,
    ownerUserId: conversation.user_id,
    text: message.content_text,
    contentType: message.content_type,
    inboundAt: message.created_at,
  }, { jobId: job.id });
  const { error } = await db.from('event_sales_inbound_jobs').update({
    status: handled ? 'completed' : 'cancelled',
    locked_at: null, locked_by: null, completed_at: new Date().toISOString(), last_error: null,
  }).eq('id', job.id).eq('account_id', accountId).eq('locked_by', job.locked_by);
  if (error) throw error;
}

async function failJob(job: InboundJob, error: unknown) {
  const reason = error instanceof Error ? error.message : String(error);
  const terminal = job.attempts >= job.max_attempts;
  const delayMs = Math.min(120_000, 15_000 * 2 ** Math.max(0, job.attempts - 1));
  const { error: updateError } = await db.from('event_sales_inbound_jobs').update({
    status: terminal ? 'failed' : 'queued', last_error: reason.slice(0, 1000),
    available_at: new Date(Date.now() + delayMs).toISOString(),
    locked_at: null, locked_by: null,
  }).eq('id', job.id).eq('account_id', accountId).eq('locked_by', job.locked_by);
  if (updateError) throw updateError;
  console.error('[fabi-inbound] processing failed', { jobId: job.id, attempt: job.attempts, terminal, reason });
  if (terminal) await escalate(job);
}

async function scanUnescalatedFailures() {
  const { data, error } = await db.from('event_sales_inbound_jobs')
    .select('id, account_id, operation_id, conversation_id, message_id, attempts, max_attempts, locked_by')
    .eq('account_id', accountId).eq('status', 'failed').is('escalated_at', null).limit(10);
  if (error) throw error;
  for (const job of data ?? []) await escalate(job as InboundJob);
}

async function runSlot(slot: number) {
  const slotId = `${workerId}-${slot}`;
  while (!stopping) {
    try {
      const { data, error } = await db.rpc('claim_event_sales_inbound_job', {
        p_account_id: accountId, p_worker_id: slotId,
      });
      if (error) throw error;
      const job = (data as InboundJob[] | null)?.[0];
      if (!job) { await wait(2000); continue; }
      try { await processJob(job); }
      catch (processError) { await failJob(job, processError); }
    } catch (error) {
      console.error('[fabi-inbound] worker loop failed', { slot, reason: error instanceof Error ? error.message : String(error) });
      await wait(5000);
    }
  }
}

console.log('[fabi-inbound] started', { concurrency, accountId });
const monitor = setInterval(() => {
  void scanUnescalatedFailures().catch(error => console.error('[fabi-inbound] escalation scan failed', error));
}, 30000);
await Promise.all(Array.from({ length: concurrency }, (_, slot) => runSlot(slot)));
clearInterval(monitor);
console.log('[fabi-inbound] stopped');
