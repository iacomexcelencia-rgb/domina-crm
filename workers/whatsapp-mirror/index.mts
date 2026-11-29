import { rm } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';
import { createClient } from '@supabase/supabase-js';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  proto,
  generateMessageIDV2,
  useMultiFileAuthState,
  type Contact,
  type ConnectionState,
  type GroupMetadata,
  type WAMessage,
} from '@whiskeysockets/baileys';
import P from 'pino';
import QRCode from 'qrcode';
import {
  indexBaileysContactNames,
  preferredBaileysContactIdentity,
  resolveBaileysContactName,
} from '../../src/lib/whatsapp/baileys-contact-names.ts';
import {
  phoneFromBaileysJid,
  resolveBaileysPeerPhone,
} from '../../src/lib/whatsapp/baileys-identity.ts';
import {
  mirrorDisconnectRequiresPairing,
  mirrorReconnectDelayMs,
} from '../../src/lib/whatsapp/mirror-reconnect-policy.ts';
import {
  MirrorRecipientError,
  resolveMirrorRecipientJid,
} from '../../src/lib/whatsapp/mirror-recipient.ts';
import {
  isWhatsAppGroupJid,
  sanitizeGroupFilename,
} from '../../src/lib/whatsapp/group-safety.ts';
import { buildBaileysOutboundContent } from '../../src/lib/whatsapp/mirror-outbound-content.ts';
import { MirrorDeliveryOutbox } from '../../src/lib/whatsapp/mirror-delivery-outbox.ts';
import { encodeMirrorRawMessage, decodeMirrorRawMessage } from '../../src/lib/whatsapp/mirror-raw-message.ts';
import { guardFabiDelivery, beginFabiDelivery, fabiDeliveryFailure, reconcileFabiHumanActivity, FABI_DELIVERY_ACCOUNT, type FabiHumanActivity } from '../../src/lib/whatsapp/mirror-fabi-guard.ts';

// Build-time smoke only: imports must load with production's real ESM loader.
// Exit before loading credentials, creating clients, or touching sessions.
if (process.env.MIRROR_BOOT_CHECK === '1') {
  console.log('DOMINA Mirror production imports loaded');
  process.exit(0);
}

type MirrorConfig = {
  id: string;
  account_id: string;
  user_id: string;
  session_storage_key: string;
  provider_status: string;
  provider_desired_state: 'connected' | 'disconnected';
  provider_session_generation: number | string;
  provider_session_clear_requested: boolean;
  provider_connection_started_at: string | null;
};

type MirrorOutboundJob = {
  id: string;
  created_at: string;
  account_id: string;
  whatsapp_config_id: string | null;
  conversation_id: string;
  contact_id: string;
  message_id: string;
  recipient_phone: string;
  content_type: 'text' | 'image' | 'document' | 'audio';
  content_text: string | null;
  media_url: string | null;
  media_mime_type: string | null;
  media_filename: string | null;
  attempts: number | string;
  event_sales_recipient_id: string | null;
  event_sales_operation_id: string | null;
  event_sales_expires_at: string | null;
  event_sales_followup_id: string | null;
  event_sales_source_inbound_at: string | null;
};

type MirrorGroupOutboundJob = {
  id: string;
  account_id: string;
  whatsapp_config_id: string;
  group_id: string;
  message_id: string;
  group_jid: string;
  content_type: 'text' | 'image' | 'document' | 'audio';
  content_text: string | null;
  media_url: string | null;
  media_mime_type: string | null;
  media_filename: string | null;
  attempts: number | string;
};

type MirrorReadReceiptJob = {
  id: string;
  account_id: string;
  whatsapp_config_id: string;
  conversation_id: string;
  message_id: string;
  provider_message_id: string;
  remote_jid: string;
  participant: string | null;
  attempts: number | string;
};

type MirrorSession = {
  accountId: string;
  configId: string;
  sessionStorageKey: string;
  generation: number;
  socket: ReturnType<typeof makeWASocket>;
  connected: boolean;
  hadRegisteredCredentials: boolean;
  stopped: boolean;
  qrRevision: number;
  connectionStartedAtMs: number;
  connectionUpdateQueue: Promise<void>;
  credentialsSaveQueue: Promise<void>;
  connectionTimeout: ReturnType<typeof setTimeout> | null;
  qrExpiryTimeout: ReturnType<typeof setTimeout> | null;
  contactNames: Map<string, string>;
  providerAccountName: string | null;
  crmOutboundMessageIds: Set<string>;
  humanPeerActivity: Map<string, FabiHumanActivity>;
  classifyingHumanMessages: Set<string>;
  groupMetadata: Map<string, GroupMetadata>;
};

type StopMode = 'restart' | 'logout';

type ReconnectState = {
  generation: number;
  attempt: number;
  nextAttemptAt: number;
};

const QR_TTL_MS = 60_000;
const CONNECTION_TIMEOUT_MS = 90_000;
const SOCKET_STOP_TIMEOUT_MS = 10_000;
const MIRROR_MEDIA_BUCKET = 'whatsapp-mirror-media';
const MAX_MIRROR_MEDIA_BYTES = 30 * 1024 * 1024;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

nextEnv.loadEnvConfig(repoRoot, process.env.NODE_ENV !== 'production');

const sessionRoot =
  process.env.MIRROR_SESSION_STORAGE_PATH ||
  path.join(repoRoot, '.mirror-sessions');
const pollMs = Number(process.env.MIRROR_POLL_INTERVAL_MS || 5000);
const appUrl =
  process.env.MIRROR_APP_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  'http://localhost:3002';
const workerSecret = process.env.MIRROR_WORKER_SECRET;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error(
    'Configure NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY para o DOMINA Mirror.'
  );
}

if (!workerSecret) {
  throw new Error('Configure MIRROR_WORKER_SECRET para proteger o worker.');
}

const supabase = createClient(supabaseUrl, serviceRoleKey);
const sessions = new Map<string, MirrorSession>();
const reconnectStates = new Map<string, ReconnectState>();
const logger = P({ level: process.env.MIRROR_LOG_LEVEL || 'info' });
const inboundOutbox = new MirrorDeliveryOutbox(path.join(sessionRoot, '_delivery-outbox'), workerSecret,
  () => Date.now(), (event, receiptId) => logger.warn({ event,receiptId },'Mirror inbound delivery retained'));
const rawInboundOutbox = new MirrorDeliveryOutbox(path.join(sessionRoot, '_raw-inbound-outbox'), workerSecret,
  () => Date.now(), (event, receiptId) => logger.warn({ event,receiptId },'Mirror raw event retained'));
const inboundWrites = new Set<Promise<void>>();
let inboundPump: Promise<void> | null = null;
let shuttingDown = false;
let latestVersionPromise: ReturnType<typeof fetchLatestBaileysVersion> | null =
  null;
const eventSalesAccountId = '871ea986-9d9b-4d7b-a0f8-da44687a1de3';
let lastEventSalesHeartbeatAt = 0;
let lastEventSalesOutreachAt = 0;
let lastEventSalesFollowUpAt = 0;
let lastEventSalesNoResponseAt = 0;

async function processEventSalesJobs() {
  if (process.env.EVENT_SALES_WORKER_ENABLED !== 'true') return;

  const now = Date.now();
  const outreachReady = process.env.EVENT_SALES_OUTREACH_WORKER_ENABLED === 'true';
  const followupReady = process.env.EVENT_SALES_FOLLOWUP_WORKER_ENABLED === 'true';
  if (now - lastEventSalesHeartbeatAt >= 30_000) {
    lastEventSalesHeartbeatAt = now;
    const { error } = await supabase.from('event_sales_worker_heartbeats').upsert({
      account_id: eventSalesAccountId,
      last_seen_at: new Date(now).toISOString(),
      outreach_ready: outreachReady,
      followup_ready: followupReady,
    });
    if (error) logger.error({ error }, 'Event sales heartbeat failed');
  }

  if (outreachReady && now - lastEventSalesOutreachAt >= 60_000) {
    lastEventSalesOutreachAt = now;
    const { drainEventSalesOutreach } = await import('../domina-jobs/event-sales.mts');
    await drainEventSalesOutreach(supabase);
  }
  if (followupReady && now - lastEventSalesFollowUpAt >= 60_000) {
    lastEventSalesFollowUpAt = now;
    const { drainEventSalesFollowUps } = await import('../domina-jobs/event-sales.mts');
    await drainEventSalesFollowUps(supabase);
  }
  if (outreachReady && now - lastEventSalesNoResponseAt >= 60 * 60_000) {
    lastEventSalesNoResponseAt = now;
    const { error } = await supabase.rpc('mark_event_sales_no_response');
    if (error) logger.error({ error }, 'Event sales no-response scan failed');
  }
}

function generationOf(config: MirrorConfig) {
  return Number(config.provider_session_generation || 0);
}

async function updateConfig(
  configId: string,
  generation: number,
  values: Record<string, unknown>,
  options: { touchUpdatedAt?: boolean } = {}
) {
  const payload = { ...values } as Record<string, unknown>;
  if (options.touchUpdatedAt !== false) {
    payload.provider_updated_at = new Date().toISOString();
    payload.updated_at = new Date().toISOString();
  }

  const { data, error } = await supabase
    .from('whatsapp_config')
    .update(payload)
    .eq('id', configId)
    .eq('provider_session_generation', generation)
    .select('id')
    .maybeSingle();

  if (error) {
    throw new Error(
      `Falha ao atualizar a configuracao ${configId}: ${error.message}`
    );
  }

  return Boolean(data);
}

async function fetchMirrorConfigs(): Promise<MirrorConfig[]> {
  const { data, error } = await supabase
    .from('whatsapp_config')
    .select(
      'id, account_id, user_id, session_storage_key, provider_status, provider_desired_state, provider_session_generation, provider_session_clear_requested, provider_connection_started_at'
    )
    .eq('provider', 'baileys');

  if (error) {
    throw new Error(`Falha ao carregar configuracoes Mirror: ${error.message}`);
  }

  return (data || []) as MirrorConfig[];
}

async function fetchQueuedOutboundJobs(): Promise<MirrorOutboundJob[]> {
  const staleBefore = new Date(Date.now() - 2 * 60_000).toISOString();
  const {error:recoverError}=await supabase.rpc('recover_fabi_deliveries');
  if(recoverError)logger.error({code:recoverError.code},'Fabi delivery recovery unavailable');
  await supabase
    .from('mirror_outbound_jobs')
    .update({ status: 'queued', claimed_at: null })
    .eq('status', 'processing')
    .or(`account_id.neq.${FABI_DELIVERY_ACCOUNT},event_sales_operation_id.is.null`)
    .lt('claimed_at', staleBefore);

  const { data, error } = await supabase
    .from('mirror_outbound_jobs')
    .select(
      'id, created_at, account_id, whatsapp_config_id, conversation_id, contact_id, message_id, recipient_phone, content_text, attempts, content_type, media_url, media_mime_type, media_filename, event_sales_recipient_id, event_sales_operation_id, event_sales_expires_at, event_sales_followup_id, event_sales_source_inbound_at'
    )
    .eq('status', 'queued')
    .or(`event_sales_retry_at.is.null,event_sales_retry_at.lte.${new Date().toISOString()}`)
    .order('created_at', { ascending: true })
    .limit(25);

  if (error) {
    throw new Error(`Falha ao carregar envios do Mirror: ${error.message}`);
  }

  return (data || []) as MirrorOutboundJob[];
}

const deliveryWaitReports = new Map<string, number>();
function reportDeliveryWait(job: MirrorOutboundJob, reason: string) {
  if (job.account_id !== FABI_DELIVERY_ACCOUNT || !job.event_sales_operation_id) return;
  const now = Date.now();
  for (const [id, at] of deliveryWaitReports) {
    if (now - at > 30 * 60_000) deliveryWaitReports.delete(id);
  }
  if (now - (deliveryWaitReports.get(job.id) ?? 0) < 60_000) return;
  deliveryWaitReports.set(job.id, now);
  logger.warn({ jobId: job.id, reason, queueAgeMs: Math.max(0, now - Date.parse(job.created_at)) },
    'Fabi outbound waiting before WhatsApp send');
}

async function processOutboundJobs() {
  // A send can succeed while the subsequent CRM update fails. Reconcile sent
  // jobs independently, without ever replaying the WhatsApp message.
  const { data: unfinalized } = await supabase.from('mirror_outbound_jobs')
    .select('id').eq('status', 'sent')
    .not('event_sales_operation_id', 'is', null)
    .is('event_sales_finalized_at', null)
    .limit(25);
  for (const pending of unfinalized || []) {
    const { error } = await supabase.rpc('finalize_event_sales_reply', {
      p_job_id: pending.id,
    });
    if (error) logger.error({ error, jobId: pending.id }, 'Event reply reconciliation failed');
  }
  const jobs = await fetchQueuedOutboundJobs();
  for (const job of jobs) {
    const session = job.whatsapp_config_id
      ? sessions.get(job.whatsapp_config_id)
      : [...sessions.values()].find(
          (candidate) =>
            candidate.accountId === job.account_id && candidate.connected
        );
    if (!session || !isCurrentSession(session) || !session.connected) {
      reportDeliveryWait(job, 'channel_not_ready');
      continue;
    }

    const deliveryGate = await guardFabiDelivery(supabase, job);
    if (deliveryGate === 'wait') { reportDeliveryWait(job, 'authorization_wait'); continue; }
    if (deliveryGate === 'cancel') { await cancelFabiDelivery(job); continue; }

    if (job.event_sales_operation_id && job.account_id !== FABI_DELIVERY_ACCOUNT) {
      const [{ data: operation }, { data: optOut }] = await Promise.all([
        supabase.from('event_sales_operations').select('status, ai_enabled')
          .eq('id', job.event_sales_operation_id).eq('account_id', job.account_id).maybeSingle(),
        supabase.from('event_sales_opt_outs').select('contact_id')
          .eq('account_id', job.account_id).eq('contact_id', job.contact_id).maybeSingle(),
      ]);
      if (
        !operation || operation.status !== 'running' || !operation.ai_enabled || optOut ||
        !job.event_sales_expires_at || Date.parse(job.event_sales_expires_at) <= Date.now()
      ) {
        await supabase.from('mirror_outbound_jobs').update({
          status: 'failed', last_error: 'Event reply expired or cancelled',
          completed_at: new Date().toISOString(),
        }).eq('id', job.id).eq('status', 'queued');
        await supabase.from('messages').update({ status: 'failed' }).eq('id', job.message_id);
        if (job.event_sales_followup_id) {
          await supabase.from('event_sales_followups').update({ status: 'skipped' })
            .eq('id', job.event_sales_followup_id).eq('status', 'queued');
        }
        continue;
      }
    }

    if (job.event_sales_followup_id && job.account_id !== FABI_DELIVERY_ACCOUNT) {
      const { data: followup } = await supabase.from('event_sales_followups')
        .select('status, source_inbound_at')
        .eq('id', job.event_sales_followup_id).eq('account_id', job.account_id)
        .maybeSingle();
      const { count: newerInbound } = followup ? await supabase.from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('conversation_id', job.conversation_id)
        .eq('sender_type', 'customer')
        .gt('created_at', followup.source_inbound_at)
        : { count: 0 };
      if (!followup || followup.status !== 'queued' || newerInbound) {
        await supabase.from('mirror_outbound_jobs').update({
          status: 'failed', last_error: 'Follow-up cancelled after customer reply',
          completed_at: new Date().toISOString(),
        }).eq('id', job.id).eq('status', 'queued');
        await supabase.from('messages').update({ status: 'failed' }).eq('id', job.message_id);
        continue;
      }
    }

    if (job.event_sales_operation_id && job.event_sales_source_inbound_at && job.account_id !== FABI_DELIVERY_ACCOUNT) {
      const { count: newerInbound, error: inboundCheckError } = await supabase
        .from('messages').select('id', { count: 'exact', head: true })
        .eq('conversation_id', job.conversation_id)
        .eq('sender_type', 'customer')
        .gt('created_at', job.event_sales_source_inbound_at);
      if (inboundCheckError) {
        logger.error({ inboundCheckError, jobId: job.id }, 'Event reply freshness check failed');
        continue;
      }
      if (newerInbound) {
        await supabase.from('mirror_outbound_jobs').update({
          status: 'failed', last_error: 'New customer message superseded this reply',
          completed_at: new Date().toISOString(),
        }).eq('id', job.id).eq('status', 'queued');
        await supabase.from('messages').update({ status: 'failed' }).eq('id', job.message_id);
        continue;
      }
    }

    if (job.event_sales_recipient_id) {
      const { data: authorization, error: authorizationError } = await supabase.rpc(
        'authorize_event_sales_send',
        { p_recipient_id: job.event_sales_recipient_id }
      );
      if (authorizationError) {
        logger.error({ authorizationError, jobId: job.id }, 'Event outreach authorization failed');
        continue;
      }
      if (authorization === 'wait') continue;
      if (authorization !== 'allowed') {
        await supabase.from('mirror_outbound_jobs').update({
          status: 'failed',
          last_error: 'Event outreach cancelled before send',
          completed_at: new Date().toISOString(),
        }).eq('id', job.id).eq('status', 'queued');
        await supabase.from('messages').update({ status: 'failed' })
          .eq('id', job.message_id);
        continue;
      }
    }

    const attempt = Number(job.attempts || 0) + 1;
    const { data: claimed, error: claimError } = await supabase
      .from('mirror_outbound_jobs')
      .update({
        status: 'processing',
        attempts: attempt,
        claimed_at: new Date().toISOString(),
        last_error: null,
      })
      .eq('id', job.id)
      .eq('status', 'queued')
      .select('id')
      .maybeSingle();

    if (claimError) {
      logger.error(
        { error: claimError, jobId: job.id },
        'failed to claim Mirror outbound job'
      );
      continue;
    }
    if (!claimed) continue;

    const isFabiReply=job.account_id===FABI_DELIVERY_ACCOUNT && Boolean(job.event_sales_operation_id);
    let socketStarted=false;
    let acknowledgedId: string | undefined;
    try {
      const recipientJid = await resolveMirrorRecipientJid(
        job.recipient_phone,
        session.socket.onWhatsApp
      );

      const finalGate = await guardFabiDelivery(supabase, job);
      if (finalGate === 'cancel') { await cancelFabiDelivery(job); continue; }
      const localHumanPause = await reconcileFabiHumanActivity(
        supabase, job, session.humanPeerActivity, [recipientJid, job.recipient_phone],
      ) || (isFabiReply && session.classifyingHumanMessages.size > 0);
      if (finalGate === 'wait' || localHumanPause) {
        reportDeliveryWait(job, localHumanPause ? 'local_human_activity_pending' : 'authorization_wait');
        await supabase.from('mirror_outbound_jobs').update({status:'queued',claimed_at:null,attempts:job.attempts})
          .eq('id',job.id).eq('status','processing');
        continue;
      }
      // Reserve BEFORE send: immediate echoes must not look like human replies.
      const reservedId = job.account_id === FABI_DELIVERY_ACCOUNT ? generateMessageIDV2(session.socket.user?.id) : undefined;
      if (reservedId) {
        const { error: reserveError } = await supabase.from('messages').update({message_id:reservedId})
          .eq('id',job.message_id).eq('conversation_id',job.conversation_id);
        if (reserveError) throw reserveError;
        session.crmOutboundMessageIds.add(reservedId);
      }

      const startGate=await beginFabiDelivery(supabase,job);
      if(startGate==='cancel'){await cancelFabiDelivery(job);continue;}
      if(startGate==='wait'){
        reportDeliveryWait(job, 'begin_delivery_wait');
        await supabase.from('mirror_outbound_jobs').update({status:'queued',claimed_at:null,attempts:job.attempts})
          .eq('id',job.id).eq('status','processing');
        continue;
      }
      // A local phone event can arrive during the last database round trip.
      if(isFabiReply && (session.classifyingHumanMessages.size>0 ||
        [recipientJid,job.recipient_phone].some(peer=>(session.humanPeerActivity.get(peer)?.at??0)>Date.now()-30*60_000))){
        reportDeliveryWait(job, 'human_activity_during_delivery_check');
        await supabase.from('mirror_outbound_jobs').update({status:'queued',claimed_at:null,attempts:job.attempts,event_sales_socket_started_at:null})
          .eq('id',job.id).eq('status','processing');
        continue;
      }

      socketStarted=true;
      const sent = await session.socket.sendMessage(
        recipientJid,
        buildBaileysOutboundContent(job),
        reservedId ? { messageId: reservedId } : undefined
      );
      const providerMessageId = sent?.key?.id;
      if (!providerMessageId) {
        throw new Error('O WhatsApp nao retornou o identificador da mensagem.');
      }

      session.crmOutboundMessageIds.add(providerMessageId);
      acknowledgedId=providerMessageId;
      if (isFabiReply) {
        deliveryWaitReports.delete(job.id);
        logger.info({ jobId: job.id, queueAgeMs: Math.max(0, Date.now() - Date.parse(job.created_at)) },
          'Fabi outbound acknowledged by WhatsApp');
      }

      // Fabi's ACK trigger atomically updates the message and followup receipt.
      if(isFabiReply){
        const {error}=await supabase.from('mirror_outbound_jobs').update({status:'sent',
          provider_message_id:providerMessageId,completed_at:new Date().toISOString(),last_error:null}).eq('id',job.id);
        if(error)throw error;
      }

      const { error: messageError } = await supabase
        .from('messages')
        .update({
          message_id: providerMessageId,
          status: 'sent',
          provider: 'baileys',
          provider_direction: 'crm_outbound',
        })
        .eq('id', job.message_id)
        .eq('conversation_id', job.conversation_id);
      if (messageError) throw messageError;

      const { error: completeError } = await supabase
        .from('mirror_outbound_jobs')
        .update({
          status: 'sent',
          provider_message_id: providerMessageId,
          completed_at: new Date().toISOString(),
          last_error: null,
        })
        .eq('id', job.id);
      if (completeError) throw completeError;
      if (job.event_sales_recipient_id) {
        await supabase.from('event_sales_recipients').update({
          status: 'sent', sent_at: new Date().toISOString(),
        })
          .eq('id', job.event_sales_recipient_id).eq('status', 'queued');
        // The self-test is exactly one message; keep AI enabled for its reply.
        const { data: recipient } = await supabase.from('event_sales_recipients')
          .select('operation_id').eq('id', job.event_sales_recipient_id).maybeSingle();
        if (recipient?.operation_id) {
          const { data: campaign } = await supabase.from('event_sales_operations')
            .select('campaign_mode, manual_contact_ids')
            .eq('id', recipient.operation_id).maybeSingle();
          await supabase.from('event_sales_operations')
            .update({ outreach_enabled: false })
            .eq('id', recipient.operation_id).eq('campaign_mode', 'test');
          if (campaign?.campaign_mode === 'manual' && campaign.manual_contact_ids?.length) {
            const { count: remaining } = await supabase.from('event_sales_recipients')
              .select('id', { count: 'exact', head: true })
              .eq('operation_id', recipient.operation_id)
              .in('contact_id', campaign.manual_contact_ids)
              .in('status', ['pending', 'sending', 'queued']);
            if (remaining === 0) {
              await supabase.from('event_sales_operations')
                .update({ outreach_enabled: false })
                .eq('id', recipient.operation_id).eq('campaign_mode', 'manual');
            }
          }
        }
      }
      if (job.event_sales_followup_id) {
        await supabase.from('event_sales_followups').update({
          status: 'sent', sent_at: new Date().toISOString(),
        }).eq('id', job.event_sales_followup_id).eq('status', 'queued');
      }
      if (job.event_sales_operation_id) {
        const { error: finalizeError } = await supabase.rpc(
          'finalize_event_sales_reply', { p_job_id: job.id }
        );
        if (finalizeError) {
          logger.error({ finalizeError, jobId: job.id }, 'Event reply sent but CRM finalization failed');
        }
      }
    } catch (error) {
      if(isFabiReply && acknowledgedId){
        // Persist an already acknowledged delivery; never put it back into the send queue.
        const {error:receiptError}=await supabase.from('mirror_outbound_jobs').update({status:'sent',
          provider_message_id:acknowledgedId,completed_at:new Date().toISOString(),last_error:null}).eq('id',job.id);
        logger.error({jobId:job.id,receiptPending:Boolean(receiptError)},'Fabi ACK received; persistence reconciliation required');
        continue;
      }
      const errorMessage =
        error instanceof Error ? error.message : 'Falha desconhecida no envio.';
      const fabiFailure=fabiDeliveryFailure(attempt,socketStarted,error instanceof MirrorRecipientError);
      const permanentlyFailed = isFabiReply ? fabiFailure.terminal :
        Boolean(job.event_sales_operation_id || job.event_sales_recipient_id) ||
        error instanceof MirrorRecipientError || attempt >= 3;

      await supabase
        .from('mirror_outbound_jobs')
        .update({
          status: permanentlyFailed ? 'failed' : 'queued',
          claimed_at: null,
          completed_at: permanentlyFailed ? new Date().toISOString() : null,
          last_error: isFabiReply ? fabiFailure.reason : errorMessage.slice(0, 500),
          ...(isFabiReply ? {event_sales_retry_at:permanentlyFailed?null:new Date(Date.now()+fabiFailure.retryDelayMs).toISOString()} : {}),
        })
        .eq('id', job.id).eq('status','processing');

      if (permanentlyFailed) {
        await supabase
          .from('messages')
          .update({ status: 'failed' })
          .eq('id', job.message_id);
        if (job.event_sales_recipient_id) {
          await supabase.from('event_sales_recipients').update({
            status: 'failed', error_message: errorMessage.slice(0, 500),
          }).eq('id', job.event_sales_recipient_id).eq('status', 'queued');
        }
        if (job.event_sales_followup_id) {
          await supabase.from('event_sales_followups').update({
            status: 'failed', error_message: errorMessage.slice(0, 500),
          }).eq('id', job.event_sales_followup_id).eq('status', 'queued');
        }
      }

      logger.error(
        { error, jobId: job.id, accountId: job.account_id, attempt },
        'DOMINA Mirror outbound send failed'
      );
    }
  }
}

async function cancelFabiDelivery(job: MirrorOutboundJob) {
  const { error } = await supabase.from('mirror_outbound_jobs').update({
    status:'failed',last_error:'fabi_delivery_cancelled',completed_at:new Date().toISOString(),
  }).eq('id',job.id).in('status',['queued','processing']);
  if (error) throw error;
  await supabase.from('messages').update({status:'failed'}).eq('id',job.message_id).eq('conversation_id',job.conversation_id);
  if (job.event_sales_followup_id) await supabase.from('event_sales_followups')
    .update({status:'cancelled',error_message:'delivery_rule_changed'})
    .eq('id',job.event_sales_followup_id).eq('status','queued');
}

async function fetchQueuedGroupOutboundJobs(): Promise<
  MirrorGroupOutboundJob[]
> {
  const staleBefore = new Date(Date.now() - 2 * 60_000).toISOString();
  await supabase
    .from('mirror_group_outbound_jobs')
    .update({ status: 'queued', claimed_at: null })
    .eq('status', 'processing')
    .lt('claimed_at', staleBefore);

  const { data, error } = await supabase
    .from('mirror_group_outbound_jobs')
    .select(
      'id, account_id, whatsapp_config_id, group_id, message_id, group_jid, content_text, attempts, content_type, media_url, media_mime_type, media_filename'
    )
    .eq('status', 'queued')
    .order('created_at', { ascending: true })
    .limit(25);

  if (error) {
    throw new Error(`Falha ao carregar envios de grupos: ${error.message}`);
  }
  return (data || []) as MirrorGroupOutboundJob[];
}

async function processGroupOutboundJobs() {
  const jobs = await fetchQueuedGroupOutboundJobs();
  for (const job of jobs) {
    const session = sessions.get(job.whatsapp_config_id);
    if (!session || !isCurrentSession(session) || !session.connected) continue;

    const attempt = Number(job.attempts || 0) + 1;
    const { data: claimed } = await supabase
      .from('mirror_group_outbound_jobs')
      .update({
        status: 'processing',
        attempts: attempt,
        claimed_at: new Date().toISOString(),
        last_error: null,
      })
      .eq('id', job.id)
      .eq('status', 'queued')
      .select('id')
      .maybeSingle();
    if (!claimed) continue;

    try {
      const { data: group } = await supabase
        .from('whatsapp_groups')
        .select('id, account_id, whatsapp_config_id, group_jid, is_enabled')
        .eq('id', job.group_id)
        .eq('account_id', job.account_id)
        .eq('whatsapp_config_id', job.whatsapp_config_id)
        .eq('group_jid', job.group_jid)
        .maybeSingle();
      if (!group?.is_enabled || !isWhatsAppGroupJid(group.group_jid)) {
        throw new Error(
          'Grupo indisponivel ou nao habilitado para envio manual.'
        );
      }

      const sent = await session.socket.sendMessage(
        group.group_jid,
        buildBaileysOutboundContent(job)
      );
      const providerMessageId = sent?.key?.id;
      if (!providerMessageId) {
        throw new Error('O WhatsApp nao confirmou o envio ao grupo.');
      }
      session.crmOutboundMessageIds.add(providerMessageId);

      const { error: messageError } = await supabase
        .from('whatsapp_group_messages')
        .update({
          provider_message_id: providerMessageId,
          status: 'sent',
        })
        .eq('id', job.message_id)
        .eq('group_id', job.group_id);
      if (messageError) throw messageError;

      const { error: jobError } = await supabase
        .from('mirror_group_outbound_jobs')
        .update({
          status: 'sent',
          provider_message_id: providerMessageId,
          completed_at: new Date().toISOString(),
          last_error: null,
        })
        .eq('id', job.id);
      if (jobError) throw jobError;

      await supabase
        .from('whatsapp_groups')
        .update({
          last_message_text:
            job.content_text ||
            (job.content_type === 'audio'
              ? '[Audio]'
              : job.content_type === 'document'
                ? `[Documento${job.media_filename ? `: ${job.media_filename}` : ''}]`
                : '[Imagem]'),
          last_message_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.group_id);
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Falha desconhecida no envio.';
      const permanentlyFailed = attempt >= 3;
      await supabase
        .from('mirror_group_outbound_jobs')
        .update({
          status: permanentlyFailed ? 'failed' : 'queued',
          claimed_at: null,
          completed_at: permanentlyFailed ? new Date().toISOString() : null,
          last_error: errorMessage.slice(0, 500),
        })
        .eq('id', job.id);
      if (permanentlyFailed) {
        await supabase
          .from('whatsapp_group_messages')
          .update({ status: 'failed' })
          .eq('id', job.message_id);
      }
      logger.error(
        { error, jobId: job.id, accountId: job.account_id, attempt },
        'DOMINA Mirror group send failed'
      );
    }
  }
}

async function fetchQueuedReadReceiptJobs(): Promise<MirrorReadReceiptJob[]> {
  const staleBefore = new Date(Date.now() - 2 * 60_000).toISOString();
  await supabase
    .from('mirror_read_receipt_jobs')
    .update({ status: 'queued', claimed_at: null })
    .eq('status', 'processing')
    .lt('claimed_at', staleBefore);

  const { data, error } = await supabase
    .from('mirror_read_receipt_jobs')
    .select(
      'id, account_id, whatsapp_config_id, conversation_id, message_id, provider_message_id, remote_jid, participant, attempts'
    )
    .eq('status', 'queued')
    .order('created_at', { ascending: true })
    .limit(50);

  if (error) {
    throw new Error(
      `Falha ao carregar confirmacoes de leitura: ${error.message}`
    );
  }
  return (data || []) as MirrorReadReceiptJob[];
}

async function processReadReceiptJobs() {
  const jobs = await fetchQueuedReadReceiptJobs();
  for (const job of jobs) {
    const session = sessions.get(job.whatsapp_config_id);
    if (!session || !isCurrentSession(session) || !session.connected) continue;

    const attempt = Number(job.attempts || 0) + 1;
    const { data: claimed, error: claimError } = await supabase
      .from('mirror_read_receipt_jobs')
      .update({
        status: 'processing',
        attempts: attempt,
        claimed_at: new Date().toISOString(),
        last_error: null,
      })
      .eq('id', job.id)
      .eq('status', 'queued')
      .select('id')
      .maybeSingle();

    if (claimError) {
      logger.error(
        { error: claimError, jobId: job.id },
        'failed to claim Mirror read receipt job'
      );
      continue;
    }
    if (!claimed) continue;

    try {
      const { data: config, error: configError } = await supabase
        .from('whatsapp_config')
        .select('send_read_receipts')
        .eq('id', job.whatsapp_config_id)
        .eq('account_id', job.account_id)
        .maybeSingle();
      if (configError) throw configError;

      if (config?.send_read_receipts !== true) {
        await supabase
          .from('mirror_read_receipt_jobs')
          .update({
            status: 'skipped',
            completed_at: new Date().toISOString(),
            last_error: null,
          })
          .eq('id', job.id);
        continue;
      }

      await session.socket.readMessages([
        {
          id: job.provider_message_id,
          remoteJid: job.remote_jid,
          fromMe: false,
          ...(job.participant ? { participant: job.participant } : {}),
        },
      ]);

      const { error: completeError } = await supabase
        .from('mirror_read_receipt_jobs')
        .update({
          status: 'sent',
          completed_at: new Date().toISOString(),
          last_error: null,
        })
        .eq('id', job.id);
      if (completeError) throw completeError;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Falha desconhecida.';
      const permanentlyFailed = attempt >= 3;
      await supabase
        .from('mirror_read_receipt_jobs')
        .update({
          status: permanentlyFailed ? 'failed' : 'queued',
          claimed_at: null,
          completed_at: permanentlyFailed ? new Date().toISOString() : null,
          last_error: errorMessage.slice(0, 500),
        })
        .eq('id', job.id);
      logger.error(
        { error, jobId: job.id, accountId: job.account_id, attempt },
        'DOMINA Mirror read receipt failed'
      );
    }
  }
}

function sessionStoragePath(sessionStorageKey: string) {
  const root = path.resolve(sessionRoot);
  const target = path.resolve(root, sessionStorageKey);
  if (!target.startsWith(`${root}${path.sep}`)) {
    throw new Error(
      'Identificador de sessao invalido para o armazenamento Mirror.'
    );
  }
  return target;
}

async function clearAuthState(sessionStorageKey: string) {
  await rm(sessionStoragePath(sessionStorageKey), {
    recursive: true,
    force: true,
  });
}

async function hasRegisteredAuthState(sessionStorageKey: string) {
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- Baileys uses this name for its auth-state helper; this is not a React hook.
    const { state } = await useMultiFileAuthState(
      sessionStoragePath(sessionStorageKey)
    );
    return Boolean(state.creds.registered);
  } catch (error) {
    logger.warn(
      { error, sessionStorageKey },
      'failed to inspect persisted Baileys credentials'
    );
    return false;
  }
}

async function getLatestBaileysVersion() {
  if (!latestVersionPromise) {
    latestVersionPromise = fetchLatestBaileysVersion().catch((error) => {
      latestVersionPromise = null;
      throw error;
    });
  }
  const { version } = await latestVersionPromise;
  return version;
}

function isCurrentSession(session: MirrorSession) {
  return !session.stopped && sessions.get(session.configId) === session;
}

function clearReconnectState(configId: string) {
  reconnectStates.delete(configId);
}

function scheduleReconnect(configId: string, generation: number) {
  const previous = reconnectStates.get(configId);
  const previousAttempt =
    previous?.generation === generation ? previous.attempt : 0;
  const attempt = previousAttempt + 1;
  const delayMs = mirrorReconnectDelayMs(attempt);
  const nextAttemptAt = Date.now() + delayMs;
  reconnectStates.set(configId, { generation, attempt, nextAttemptAt });
  return { attempt, delayMs, nextAttemptAt };
}

function reconnectIsDue(configId: string, generation: number) {
  const state = reconnectStates.get(configId);
  if (!state || state.generation !== generation) {
    clearReconnectState(configId);
    return true;
  }
  return state.nextAttemptAt <= Date.now();
}

function cancelSessionTimers(session: MirrorSession) {
  if (session.connectionTimeout) clearTimeout(session.connectionTimeout);
  if (session.qrExpiryTimeout) clearTimeout(session.qrExpiryTimeout);
  session.connectionTimeout = null;
  session.qrExpiryTimeout = null;
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function stopRuntimeSession(
  session: MirrorSession,
  mode: StopMode,
  clearAuth: boolean
) {
  if (session.stopped) {
    const current = sessions.get(session.configId);
    if (clearAuth && (!current || current === session)) {
      await clearAuthState(session.sessionStorageKey);
    }
    return;
  }

  session.stopped = true;
  cancelSessionTimers(session);
  if (sessions.get(session.configId) === session) {
    sessions.delete(session.configId);
  }

  try {
    if (mode === 'logout') {
      await withTimeout(
        session.socket.logout('DOMINA Mirror desconectado pelo usuario.'),
        SOCKET_STOP_TIMEOUT_MS,
        'Tempo limite ao encerrar socket WhatsApp.'
      );
    } else {
      await withTimeout(
        session.socket.end(new Error('DOMINA Mirror reiniciando sessao.')),
        SOCKET_STOP_TIMEOUT_MS,
        'Tempo limite ao encerrar socket WhatsApp.'
      );
    }
  } catch (error) {
    logger.warn(
      { error, accountId: session.accountId, mode },
      'socket stop did not finish cleanly'
    );
    if (mode === 'logout') {
      await session.socket.end(undefined).catch(() => undefined);
    }
  }

  if (clearAuth) await clearAuthState(session.sessionStorageKey);
}

function connectionStartedAt(config: MirrorConfig) {
  const parsed = config.provider_connection_started_at
    ? Date.parse(config.provider_connection_started_at)
    : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Date.now();
}

async function expireQr(session: MirrorSession, qrRevision: number) {
  if (!isCurrentSession(session) || session.qrRevision !== qrRevision) return;
  session.qrExpiryTimeout = null;
  const accepted = await updateConfig(session.configId, session.generation, {
    provider_status: 'connecting',
    provider_qr_code: null,
    provider_qr_updated_at: null,
    provider_qr_expires_at: null,
    provider_worker_heartbeat_at: new Date().toISOString(),
  });
  if (!accepted) await stopRuntimeSession(session, 'restart', false);
}

async function handleConnectionTimeout(session: MirrorSession) {
  if (!isCurrentSession(session) || session.connected) return;

  const clearPartialAuth = !session.hadRegisteredCredentials;
  await stopRuntimeSession(session, 'restart', clearPartialAuth);
  if (session.hadRegisteredCredentials) {
    const retry = scheduleReconnect(session.configId, session.generation);
    await updateConfig(session.configId, session.generation, {
      provider_status: 'connecting',
      provider_qr_code: null,
      provider_qr_updated_at: null,
      provider_qr_expires_at: null,
      provider_connection_started_at: new Date().toISOString(),
      provider_last_error: `Conexao temporariamente indisponivel. Nova tentativa automatica em ${Math.ceil(retry.delayMs / 1000)} segundos.`,
      provider_worker_heartbeat_at: new Date().toISOString(),
      status: 'disconnected',
      connected_at: null,
    });
    return;
  }

  await updateConfig(session.configId, session.generation, {
    provider_status: 'error',
    provider_qr_code: null,
    provider_qr_updated_at: null,
    provider_qr_expires_at: null,
    provider_last_error:
      'O QR Code nao foi conectado em 90 segundos. Clique em conectar para tentar novamente.',
    provider_worker_heartbeat_at: new Date().toISOString(),
    status: 'disconnected',
    connected_at: null,
  });
}

async function startSession(config: MirrorConfig) {
  const generation = generationOf(config);
  const existing = sessions.get(config.id);
  if (existing?.generation === generation && isCurrentSession(existing)) return;

  const authPath = sessionStoragePath(config.session_storage_key);
  // eslint-disable-next-line react-hooks/rules-of-hooks -- Baileys uses this name for its auth-state helper; this is not a React hook.
  const authState = await useMultiFileAuthState(authPath);
  const { state, saveCreds } = authState;
  const startedAt =
    config.provider_status === 'connected' || state.creds.registered
      ? Date.now()
      : connectionStartedAt(config);
  const startedAtIso = new Date(startedAt).toISOString();

  const accepted = await updateConfig(config.id, generation, {
    provider_status: 'connecting',
    provider_connection_started_at: startedAtIso,
    provider_worker_heartbeat_at: new Date().toISOString(),
    provider_qr_code: null,
    provider_qr_updated_at: null,
    provider_qr_expires_at: null,
    provider_last_error: null,
    status: 'disconnected',
    connected_at: null,
    provider_mode: 'mirror',
  });
  if (!accepted || shuttingDown) return;

  // A leitura do QR pode gravar credenciais parciais antes do reinicio exigido
  // pelo WhatsApp. Elas so devem ser apagadas por uma desconexao explicita ou
  // por timeout, nunca durante a reconexao normal do handshake.
  let version: Awaited<ReturnType<typeof getLatestBaileysVersion>>;
  try {
    const remainingStartupMs = Math.max(
      1,
      startedAt + CONNECTION_TIMEOUT_MS - Date.now()
    );
    version = await withTimeout(
      getLatestBaileysVersion(),
      remainingStartupMs,
      'O DOMINA Mirror nao conseguiu iniciar a conexao em 90 segundos.'
    );
  } catch (error) {
    latestVersionPromise = null;
    if (!state.creds.registered)
      await clearAuthState(config.session_storage_key);
    throw error;
  }

  const socket = makeWASocket({
    version,
    auth: state,
    logger: logger.child({ accountId: config.account_id }),
    printQRInTerminal: false,
    syncFullHistory: false,
    browser: Browsers.ubuntu('DOMINA Mirror'),
  });

  const session: MirrorSession = {
    accountId: config.account_id,
    configId: config.id,
    sessionStorageKey: config.session_storage_key,
    generation,
    socket,
    connected: false,
    hadRegisteredCredentials: Boolean(state.creds.registered),
    stopped: false,
    qrRevision: 0,
    connectionStartedAtMs: startedAt,
    connectionUpdateQueue: Promise.resolve(),
    credentialsSaveQueue: Promise.resolve(),
    connectionTimeout: null,
    qrExpiryTimeout: null,
    contactNames: new Map(),
    providerAccountName:
      state.creds.me?.name?.trim() ||
      state.creds.me?.verifiedName?.trim() ||
      state.creds.me?.notify?.trim() ||
      null,
    crmOutboundMessageIds: new Set<string>(),
    humanPeerActivity: new Map<string, FabiHumanActivity>(),
    classifyingHumanMessages: new Set<string>(),
    groupMetadata: new Map<string, GroupMetadata>(),
  };
  sessions.set(config.id, session);

  const remainingConnectionMs = Math.max(
    0,
    startedAt + CONNECTION_TIMEOUT_MS - Date.now()
  );
  session.connectionTimeout = setTimeout(() => {
    void handleConnectionTimeout(session).catch((error) => {
      logger.error(
        { error, accountId: session.accountId, generation },
        'failed to handle connection timeout'
      );
    });
  }, remainingConnectionMs);

  socket.ev.on('creds.update', (credentials) => {
    if (!isCurrentSession(session)) return;
    if (credentials.registered) session.hadRegisteredCredentials = true;
    if (credentials.me) {
      session.providerAccountName =
        credentials.me.name?.trim() ||
        credentials.me.verifiedName?.trim() ||
        credentials.me.notify?.trim() ||
        session.providerAccountName;
    }
    session.credentialsSaveQueue = session.credentialsSaveQueue
      .catch((error) => {
        logger.error(
          { error, accountId: session.accountId, generation },
          'previous Baileys credential save failed'
        );
      })
      .then(() => saveCreds());
    void session.credentialsSaveQueue.catch((error) => {
      logger.error(
        { error, accountId: session.accountId, generation },
        'failed to persist Baileys credentials'
      );
    });
  });

  socket.ev.on('connection.update', (update) => {
    session.connectionUpdateQueue = session.connectionUpdateQueue
      .then(() => handleConnectionUpdate(config, session, update))
      .catch((error) => {
        logger.error(
          { error, accountId: session.accountId, generation },
          'failed to process connection update'
        );
      });
  });

  socket.ev.on('messages.upsert', ({ messages }) => {
    if (!isCurrentSession(session)) return;
    const write = handleMessages(config, session, messages).catch((error) => {
      logger.error(
        { error, accountId: session.accountId, generation },
        'failed to process mirrored messages'
      );
    });
    inboundWrites.add(write);
    void write.finally(() => inboundWrites.delete(write));
  });

  socket.ev.on('messaging-history.set', ({ contacts }) => {
    if (!isCurrentSession(session)) return;
    indexBaileysContactNames(session.contactNames, contacts);
  });

  socket.ev.on('contacts.upsert', (contacts) => {
    if (!isCurrentSession(session)) return;
    indexBaileysContactNames(session.contactNames, contacts);
    void deliverContactNameUpdates(config, session, contacts).catch((error) => {
      logger.error(
        { error, accountId: session.accountId, generation },
        'failed to synchronize mirrored contact names'
      );
    });
  });

  socket.ev.on('contacts.update', (contacts) => {
    if (!isCurrentSession(session)) return;
    indexBaileysContactNames(session.contactNames, contacts);
    void deliverContactNameUpdates(config, session, contacts).catch((error) => {
      logger.error(
        { error, accountId: session.accountId, generation },
        'failed to synchronize mirrored contact names'
      );
    });
  });

  socket.ev.on('groups.upsert', (groups) => {
    if (!isCurrentSession(session)) return;
    for (const group of groups) session.groupMetadata.set(group.id, group);
    void deliverGroups(config, groups).catch((error) => {
      logger.error(
        { error, accountId: session.accountId, generation },
        'failed to synchronize WhatsApp groups'
      );
    });
  });

  socket.ev.on('groups.update', (updates) => {
    if (!isCurrentSession(session)) return;
    const groups = updates.flatMap((update) => {
      if (!update.id) return [];
      const cached = session.groupMetadata.get(update.id);
      if (!cached) return [];
      const merged = { ...cached, ...update, id: update.id } as GroupMetadata;
      session.groupMetadata.set(merged.id, merged);
      return [merged];
    });
    if (groups.length === 0) return;
    void deliverGroups(config, groups).catch((error) => {
      logger.error(
        { error, accountId: session.accountId, generation },
        'failed to refresh WhatsApp group metadata'
      );
    });
  });
}

async function resolveContactPhone(
  session: MirrorSession,
  contact: Partial<Contact>
) {
  for (const candidate of [contact.phoneNumber, contact.id, contact.lid]) {
    const phone = phoneFromBaileysJid(candidate);
    if (phone) return phone;
  }

  const lid = [contact.lid, contact.id].find(
    (candidate) =>
      candidate?.endsWith('@lid') || candidate?.endsWith('@hosted.lid')
  );
  if (!lid) return null;

  const mappedJid =
    await session.socket.signalRepository.lidMapping.getPNForLID(lid);
  return phoneFromBaileysJid(mappedJid);
}

async function deliverContactNameUpdates(
  config: MirrorConfig,
  session: MirrorSession,
  contacts: Partial<Contact>[]
) {
  const updates = [];
  for (const contact of contacts) {
    const identity = preferredBaileysContactIdentity(contact);
    if (!identity) continue;

    const phone = await resolveContactPhone(session, contact);
    if (!phone) continue;

    updates.push({
      accountId: config.account_id,
      whatsappConfigId: config.id,
      phone,
      contactName: identity.name,
      contactNameSource: identity.source,
      providerAccountName: session.providerAccountName,
    });
  }

  if (updates.length === 0) return;
  for (let index=0; index<updates.length; index+=50) {
    await deliverPayload({ contacts: updates.slice(index,index+50) });
  }
}

function normalizedGroup(config: MirrorConfig, group: GroupMetadata) {
  return {
    accountId: config.account_id,
    whatsappConfigId: config.id,
    groupJid: group.id,
    subject: group.subject || 'Grupo sem nome',
    description: group.desc || null,
    participantCount: group.size ?? group.participants?.length ?? 0,
    isAnnouncement: Boolean(group.announce),
  };
}

async function deliverGroups(config: MirrorConfig, groups: GroupMetadata[]) {
  const normalized = groups
    .filter((group) => isWhatsAppGroupJid(group.id))
    .map((group) => normalizedGroup(config, group));
  for (let index = 0; index < normalized.length; index += 50) {
    await deliverPayload({ groups: normalized.slice(index, index + 50) });
  }
}

async function syncAllGroups(config: MirrorConfig, session: MirrorSession) {
  const groups = await session.socket.groupFetchAllParticipating();
  const values = Object.values(groups);
  for (const group of values) session.groupMetadata.set(group.id, group);
  await deliverGroups(config, values);
}

async function handleConnectionUpdate(
  config: MirrorConfig,
  session: MirrorSession,
  update: Partial<ConnectionState>
) {
  if (!isCurrentSession(session)) return;

  logger.info(
    {
      accountId: config.account_id,
      generation: session.generation,
      connection: update.connection,
      hasQr: Boolean(update.qr),
      receivedPendingNotifications: update.receivedPendingNotifications,
      isNewLogin: Boolean(
        (update as Partial<ConnectionState> & { isNewLogin?: boolean })
          .isNewLogin
      ),
    },
    'connection update'
  );

  const isNewLogin = Boolean(
    (update as Partial<ConnectionState> & { isNewLogin?: boolean }).isNewLogin
  );
  if (isNewLogin) {
    session.hadRegisteredCredentials = true;
    if (session.qrExpiryTimeout) clearTimeout(session.qrExpiryTimeout);
    session.qrExpiryTimeout = null;
  }

  if (update.qr && !session.hadRegisteredCredentials) {
    session.qrRevision += 1;
    const qrRevision = session.qrRevision;
    if (session.qrExpiryTimeout) clearTimeout(session.qrExpiryTimeout);
    const qrCode = await QRCode.toDataURL(update.qr, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 320,
    });
    if (
      !isCurrentSession(session) ||
      session.connected ||
      session.qrRevision !== qrRevision
    ) {
      return;
    }

    const now = Date.now();
    const expiresAt = new Date(now + QR_TTL_MS).toISOString();
    const accepted = await updateConfig(config.id, session.generation, {
      provider_status: 'qr_pending',
      provider_qr_code: qrCode,
      provider_qr_updated_at: new Date(now).toISOString(),
      provider_qr_expires_at: expiresAt,
      provider_worker_heartbeat_at: new Date().toISOString(),
      provider_last_error: null,
      status: 'disconnected',
      connected_at: null,
      provider_mode: 'mirror',
    });
    if (!accepted) {
      await stopRuntimeSession(session, 'restart', false);
      return;
    }

    session.qrExpiryTimeout = setTimeout(() => {
      void expireQr(session, qrRevision).catch((error) => {
        logger.error(
          {
            error,
            accountId: session.accountId,
            generation: session.generation,
          },
          'failed to expire QR code'
        );
      });
    }, QR_TTL_MS);
  }

  if (update.connection === 'open') {
    session.connected = true;
    session.hadRegisteredCredentials = true;
    clearReconnectState(session.configId);
    session.providerAccountName =
      session.socket.user?.name?.trim() ||
      session.socket.user?.verifiedName?.trim() ||
      session.socket.user?.notify?.trim() ||
      session.providerAccountName;
    cancelSessionTimers(session);
    const connectedPhone = session.socket.user?.id
      ?.split(':')[0]
      ?.split('@')[0];
    const accepted = await updateConfig(config.id, session.generation, {
      provider_status: 'connected',
      provider_qr_code: null,
      provider_qr_updated_at: null,
      provider_qr_expires_at: null,
      provider_last_error: null,
      provider_session_clear_requested: false,
      provider_connection_started_at: null,
      provider_worker_heartbeat_at: new Date().toISOString(),
      provider_phone: connectedPhone || null,
      status: 'connected',
      connected_at: new Date().toISOString(),
      provider_mode: 'mirror',
    });
    if (!accepted) {
      await stopRuntimeSession(session, 'restart', false);
    } else {
      void syncAllGroups(config, session).catch((error) => {
        logger.error(
          {
            error,
            accountId: session.accountId,
            generation: session.generation,
          },
          'failed to discover WhatsApp groups after connection'
        );
      });
    }
  }

  if (update.connection === 'close') {
    const statusCode = (
      update.lastDisconnect?.error as
        { output?: { statusCode?: number } } | undefined
    )?.output?.statusCode;
    const requiresPairing = mirrorDisconnectRequiresPairing(statusCode);
    const loggedOut = statusCode === DisconnectReason.loggedOut;
    const restartRequired = statusCode === DisconnectReason.restartRequired;
    const message =
      update.lastDisconnect?.error instanceof Error
        ? update.lastDisconnect.error.message
        : 'Conexao encerrada.';

    try {
      await withTimeout(
        session.credentialsSaveQueue,
        SOCKET_STOP_TIMEOUT_MS,
        'Tempo limite ao salvar credenciais do WhatsApp.'
      );
    } catch (error) {
      logger.error(
        { error, accountId: session.accountId, generation: session.generation },
        'failed to flush Baileys credentials before reconnecting'
      );
    }

    session.stopped = true;
    cancelSessionTimers(session);
    if (sessions.get(config.id) === session) {
      sessions.delete(config.id);
    }

    if (requiresPairing) {
      clearReconnectState(config.id);
      await clearAuthState(config.session_storage_key);
    }

    const reconnectStartedAt = restartRequired
      ? new Date()
      : session.connected
        ? new Date()
        : new Date(session.connectionStartedAtMs);
    logger.warn(
      {
        accountId: config.account_id,
        generation: session.generation,
        statusCode,
        loggedOut,
        requiresPairing,
        restartRequired,
        message,
      },
      'WhatsApp connection closed'
    );

    const accepted = await updateConfig(config.id, session.generation, {
      provider_status: 'connecting',
      provider_qr_code: null,
      provider_qr_updated_at: null,
      provider_qr_expires_at: null,
      provider_session_clear_requested: requiresPairing,
      provider_connection_started_at: reconnectStartedAt.toISOString(),
      provider_worker_heartbeat_at: new Date().toISOString(),
      provider_last_error: requiresPairing
        ? 'A sessao do WhatsApp perdeu a autenticacao. Preparando um novo QR Code.'
        : restartRequired
          ? null
          : `Conexao interrompida${statusCode ? ` (codigo ${statusCode})` : ''}: ${message}`,
      status: 'disconnected',
      connected_at: null,
    });

    // O WhatsApp encerra o primeiro socket com codigo 515 depois de aceitar o
    // QR. Isso faz parte do pareamento: as credenciais salvas devem ser usadas
    // imediatamente em um novo socket, sem exibir outro QR ao usuario.
    if (accepted && restartRequired && !requiresPairing && !shuttingDown) {
      await startSession({
        ...config,
        provider_status: 'connecting',
        provider_connection_started_at: reconnectStartedAt.toISOString(),
      });
    } else if (accepted && !requiresPairing && !shuttingDown) {
      const retry = scheduleReconnect(config.id, session.generation);
      logger.info(
        {
          accountId: config.account_id,
          generation: session.generation,
          attempt: retry.attempt,
          delayMs: retry.delayMs,
        },
        'WhatsApp reconnect scheduled'
      );
    }
  }
}

async function handleMessages(
  config: MirrorConfig,
  session: MirrorSession,
  messages: WAMessage[]
) {
  for (const message of messages) {
    if (!message.message || !message.key.remoteJid || message.key.remoteJid === 'status@broadcast') continue;
    // Capture before any database lookup, including human/echo classification.
    await rawInboundOutbox.enqueue({ config, generation:session.generation, ...encodeMirrorRawMessage(message,proto.WebMessageInfo) });
    if (config.account_id === FABI_DELIVERY_ACCOUNT && message.key.fromMe && !isWhatsAppGroupJid(message.key.remoteJid)) {
      const id=message.key.id || '';
      session.classifyingHumanMessages.add(id);
      try {
        let echo=session.crmOutboundMessageIds.has(id);
        if (!echo && id) {
          const {data,error}=await supabase.from('messages').select('id,conversations!inner(account_id,whatsapp_config_id)')
            .eq('message_id',id).eq('conversations.account_id',config.account_id)
            .eq('conversations.whatsapp_config_id',config.id).limit(1);
          if(error)throw error;
          echo=Boolean(data?.length);
        }
        if (!echo) {
          const stamp=Number(message.messageTimestamp || Date.now());
          const at=Math.min(Date.now(),stamp<1e12?stamp*1000:stamp);
          const activity = { at };
          session.humanPeerActivity.set(message.key.remoteJid,activity);
          const phone=await resolveBaileysPeerPhone(message.key,lid=>session.socket.signalRepository.lidMapping.getPNForLID(lid));
          if(phone)session.humanPeerActivity.set(phone,activity);
        }
      } catch {
        session.humanPeerActivity.set(message.key.remoteJid,{ at: Date.now() });
      } finally { session.classifyingHumanMessages.delete(id); }
    }
  }
  startInboundPump();
}

async function normalizeBaileysMessage(
  config: MirrorConfig,
  session: MirrorSession,
  message: WAMessage
) {
  const remoteJid = message.key.remoteJid || '';
  if (!remoteJid || remoteJid === 'status@broadcast') {
    return null;
  }

  if (isWhatsAppGroupJid(remoteJid)) {
    return normalizeBaileysGroupMessage(config, session, message, remoteJid);
  }

  const peerPhone = await resolveBaileysPeerPhone(message.key, (lid) =>
    session.socket.signalRepository.lidMapping.getPNForLID(lid)
  );
  if (!peerPhone) {
    throw new Error('Peer phone mapping unavailable; raw event retained');
  }

  const messageObject = unwrapMessage(message.message);
  if (!messageObject) return null;

  const type = inferContentType(messageObject);
  const text = extractText(messageObject);
  const media = await persistMirrorMedia(
    config,
    session,
    message,
    type,
    'direct'
  );
  const timestamp = Number(message.messageTimestamp || Date.now());
  const fromMe = Boolean(message.key.fromMe);
  if (
    fromMe &&
    message.key.id &&
    session.crmOutboundMessageIds.delete(message.key.id)
  ) {
    return null;
  }
  const addressBookName = resolveBaileysContactName(
    session.contactNames,
    message.key,
    peerPhone
  );
  const contactName = fromMe
    ? addressBookName
    : message.pushName?.trim() || addressBookName;

  return {
    provider: 'baileys',
    providerMode: 'mirror',
    direction: fromMe ? 'phone_outbound' : 'customer_inbound',
    accountId: config.account_id,
    whatsappConfigId: config.id,
    configOwnerUserId: config.user_id,
    providerMessageId: message.key.id || `baileys-${Date.now()}`,
    from: peerPhone,
    contactName,
    contactNameSource: fromMe
      ? addressBookName
        ? 'address_book'
        : null
      : message.pushName
        ? 'peer_profile'
        : addressBookName
          ? 'address_book'
          : null,
    providerAccountName:
      session.providerAccountName ||
      (fromMe ? message.pushName?.trim() || null : null),
    timestamp,
    type,
    text,
    mediaUrl: media
      ? `/api/whatsapp/mirror-media/${encodeURIComponent(message.key.id || '')}`
      : null,
    mediaStoragePath: media?.path || null,
    mediaMimeType: media?.mimeType || null,
    mediaFilename: media?.filename || null,
    mediaSizeBytes: media?.sizeBytes || null,
    raw: {
      key: message.key,
      pushName: message.pushName,
      messageTimestamp: message.messageTimestamp,
      message,
    },
  };
}

async function normalizeBaileysGroupMessage(
  config: MirrorConfig,
  session: MirrorSession,
  message: WAMessage,
  groupJid: string
) {
  const messageObject = unwrapMessage(message.message);
  if (!messageObject) return null;

  const fromMe = Boolean(message.key.fromMe);
  if (
    fromMe &&
    message.key.id &&
    session.crmOutboundMessageIds.delete(message.key.id)
  ) {
    return null;
  }

  let group = session.groupMetadata.get(groupJid);
  if (!group) {
    group = await session.socket.groupMetadata(groupJid);
    session.groupMetadata.set(groupJid, group);
    await deliverGroups(config, [group]);
  }

  const { data: enabledGroup, error: groupReadError } = await supabase
    .from('whatsapp_groups')
    .select('is_enabled')
    .eq('account_id', config.account_id)
    .eq('whatsapp_config_id', config.id)
    .eq('group_jid', groupJid)
    .maybeSingle();
  if (groupReadError || !enabledGroup) throw new Error('Group state unavailable; raw event retained');
  if (!enabledGroup.is_enabled) return null;

  const senderPhone = await resolveBaileysPeerPhone(message.key, (lid) =>
    session.socket.signalRepository.lidMapping.getPNForLID(lid)
  );
  const senderJid =
    message.key.participantAlt || message.key.participant || null;
  const type = inferContentType(messageObject);
  const media = await persistMirrorMedia(
    config,
    session,
    message,
    type,
    `groups/${groupJid.replace(/[^a-zA-Z0-9._-]/g, '_')}`
  );

  return {
    ...normalizedGroup(config, group),
    providerMessageId: message.key.id || `baileys-group-${Date.now()}`,
    direction: fromMe ? 'phone_outbound' : 'participant_inbound',
    senderJid,
    senderPhone,
    senderName:
      message.pushName?.trim() ||
      (senderPhone
        ? resolveBaileysContactName(
            session.contactNames,
            message.key,
            senderPhone
          )
        : null),
    timestamp: Number(message.messageTimestamp || Date.now()),
    type,
    text: extractText(messageObject),
    mediaStoragePath: media?.path || null,
    mediaMimeType: media?.mimeType || null,
    mediaFilename: media?.filename || null,
    mediaSizeBytes: media?.sizeBytes || null,
    raw: {
      key: message.key,
      pushName: message.pushName,
      messageTimestamp: message.messageTimestamp,
    },
  };
}

async function persistMirrorMedia(
  config: MirrorConfig,
  session: MirrorSession,
  message: WAMessage,
  type: string,
  scope: string
) {
  if (!['image', 'video', 'document', 'audio'].includes(type)) return null;
  try {
    const metadata = mediaMetadata(message.message, type, message.key.id);
    if (metadata.declaredSize > MAX_MIRROR_MEDIA_BYTES) {
      logger.warn(
        { accountId: config.account_id, messageId: message.key.id, type },
        'skipping oversized Mirror media'
      );
      return null;
    }

    const buffer = await downloadMediaMessage(
      message,
      'buffer',
      {},
      {
        logger,
        reuploadRequest: session.socket.updateMediaMessage,
      }
    );
    if (buffer.byteLength > MAX_MIRROR_MEDIA_BYTES) {
      logger.warn(
        { accountId: config.account_id, messageId: message.key.id, type },
        'skipping downloaded Mirror media above the 30 MB limit'
      );
      return null;
    }

    const messageId = (message.key.id || `media-${Date.now()}`).replace(
      /[^a-zA-Z0-9._-]/g,
      '_'
    );
    const path = `${config.account_id}/${config.id}/${scope}/${messageId}/${metadata.filename}`;
    const { error } = await supabase.storage
      .from(MIRROR_MEDIA_BUCKET)
      .upload(path, buffer, {
        contentType: metadata.mimeType,
        upsert: true,
      });
    if (error) {
      throw new Error(`Falha ao guardar anexo do WhatsApp: ${error.message}`);
    }

    return {
      path,
      mimeType: metadata.mimeType,
      filename: metadata.filename,
      sizeBytes: buffer.byteLength,
    };
  } catch (error) {
    logger.error({ accountId:config.account_id,type },'Mirror media unavailable; raw event retained for retry');
    throw error;
  }
}

function mediaMetadata(
  message: WAMessage['message'],
  type: string,
  providerMessageId: string | null | undefined
) {
  const record = unwrapMessage(message) || {};
  const node = (
    type === 'audio'
      ? record.audioMessage
      : type === 'image'
        ? record.imageMessage
        : type === 'video'
          ? record.videoMessage
          : record.documentMessage
  ) as
    | {
        mimetype?: string | null;
        fileName?: string | null;
        fileLength?: number | bigint | { toString(): string } | null;
      }
    | undefined;
  const defaultMimeType =
    type === 'audio'
      ? 'audio/ogg'
      : type === 'image'
        ? 'image/jpeg'
        : type === 'video'
          ? 'video/mp4'
          : 'application/octet-stream';
  const mimeType = node?.mimetype || defaultMimeType;
  const extension = extensionFromMime(mimeType, type);
  const baseName =
    type === 'audio'
      ? 'audio'
      : type === 'image'
        ? 'imagem'
        : type === 'video'
          ? 'video'
          : 'documento';
  const fallbackName = `${baseName}-${providerMessageId || Date.now()}.${extension}`;
  const filename = sanitizeGroupFilename(node?.fileName) || fallbackName;
  const declaredSize = Number(node?.fileLength?.toString?.() || 0);
  return { mimeType, filename, declaredSize };
}

function extensionFromMime(mimeType: string, type: string) {
  if (mimeType.includes('jpeg')) return 'jpg';
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('gif')) return 'gif';
  if (mimeType.includes('mpeg')) return 'mp3';
  if (mimeType.includes('mp4')) return type === 'audio' ? 'm4a' : 'mp4';
  if (mimeType.includes('wav')) return 'wav';
  if (mimeType.includes('ogg')) return 'ogg';
  if (mimeType.includes('pdf')) return 'pdf';
  return type === 'audio' ? 'audio' : type === 'document' ? 'bin' : type;
}

function unwrapMessage(message: WAMessage['message']) {
  if (!message) return null;
  const record = message as Record<string, unknown>;
  const ephemeral = record.ephemeralMessage as
    { message?: WAMessage['message'] } | undefined;
  if (ephemeral?.message) return unwrapMessage(ephemeral.message);
  const viewOnce = record.viewOnceMessage as
    { message?: WAMessage['message'] } | undefined;
  if (viewOnce?.message) return unwrapMessage(viewOnce.message);
  return record;
}

function extractText(message: Record<string, unknown>) {
  const extended = message.extendedTextMessage as { text?: string } | undefined;
  const image = message.imageMessage as { caption?: string } | undefined;
  const video = message.videoMessage as { caption?: string } | undefined;
  const document = message.documentMessage as
    { caption?: string; fileName?: string } | undefined;
  return (
    (typeof message.conversation === 'string' ? message.conversation : null) ||
    extended?.text ||
    image?.caption ||
    video?.caption ||
    document?.caption ||
    document?.fileName ||
    null
  );
}

function inferContentType(message: Record<string, unknown>) {
  if (message.imageMessage) return 'image';
  if (message.videoMessage) return 'video';
  if (message.audioMessage) return 'audio';
  if (message.documentMessage) return 'document';
  if (message.locationMessage) return 'location';
  return 'text';
}

async function deliverPayload(payload: unknown) {
  // Persist before HTTP. A restart or timeout no longer discards the normalized event.
  await inboundOutbox.enqueue(payload as Record<string, unknown>);
  startInboundPump();
}

function startInboundPump() {
  if (inboundPump || shuttingDown) return;
  inboundPump = pumpInbound().catch(() => {
    logger.error('Mirror inbound pump unavailable; durable events retained');
  }).finally(() => { inboundPump=null; });
}

async function pumpInbound() {
  const headers = { 'Content-Type':'application/json','x-mirror-worker-secret':workerSecret! };
  await rawInboundOutbox.drain(async payload => {
    const config=payload.config as MirrorConfig;
    const session=sessions.get(config.id);
    if (!session || !isCurrentSession(session) || session.generation !== payload.generation) {
      throw new Error('Original session unavailable; raw event retained');
    }
    const message=decodeMirrorRawMessage(payload,proto.WebMessageInfo);
    const normalized=await normalizeBaileysMessage(config,session,message);
    if (normalized) {
      await inboundOutbox.enqueue(isWhatsAppGroupJid(message.key.remoteJid)
        ? {groupMessage:normalized} : {message:normalized});
    }
    return Response.json({success:true,durableAccepted:true,receipts:['local-normalized-receipt']},{status:202});
  });
  await inboundOutbox.drain(payload => fetch(`${appUrl.replace(/\/+$/, '')}/api/whatsapp/mirror/events`, {
    method:'POST',headers,body:JSON.stringify(payload),signal:AbortSignal.timeout(15_000),
  }));
  // Independent of incoming traffic: recover server receipts after crashes/backoff.
  const { count, error } = await supabase.from('mirror_inbound_events')
    .select('id',{ head:true,count:'exact' }).in('status',['pending','processing']);
  if (error) throw error;
  if (count) {
    const response = await fetch(`${appUrl.replace(/\/+$/, '')}/api/whatsapp/mirror/inbox`, {
      method:'POST',headers,body:'{}',signal:AbortSignal.timeout(55_000),
    });
    if (!response.ok) throw new Error('Mirror inbox consumer unavailable');
  }
}

async function reconcileSessions() {
  const configs = await fetchMirrorConfigs();
  const configuredConfigIds = new Set(configs.map((config) => config.id));

  for (const [configId, session] of sessions) {
    if (!configuredConfigIds.has(configId)) {
      await stopRuntimeSession(session, 'restart', false);
    }
  }

  await Promise.all(configs.map((config) => reconcileConfig(config)));
}

async function reconcileConfig(config: MirrorConfig) {
  const generation = generationOf(config);
  let session = sessions.get(config.id);

  const heartbeatAccepted = await updateConfig(
    config.id,
    generation,
    { provider_worker_heartbeat_at: new Date().toISOString() },
    { touchUpdatedAt: false }
  );
  if (!heartbeatAccepted) {
    if (session) await stopRuntimeSession(session, 'restart', false);
    return;
  }

  const generationChanged = session && session.generation !== generation;
  const requiresClear = Boolean(config.provider_session_clear_requested);

  if (session && (generationChanged || requiresClear)) {
    await stopRuntimeSession(
      session,
      requiresClear ? 'logout' : 'restart',
      requiresClear
    );
    session = undefined;
  }

  if (config.provider_desired_state === 'disconnected') {
    clearReconnectState(config.id);
    if (session) {
      await stopRuntimeSession(
        session,
        requiresClear ? 'logout' : 'restart',
        requiresClear
      );
    } else if (requiresClear) {
      await clearAuthState(config.session_storage_key);
    }

    await updateConfig(config.id, generation, {
      provider_status: 'disconnected',
      provider_session_clear_requested: false,
      provider_connection_started_at: null,
      provider_qr_code: null,
      provider_qr_updated_at: null,
      provider_qr_expires_at: null,
      provider_last_error: null,
      provider_worker_heartbeat_at: new Date().toISOString(),
      status: 'disconnected',
      connected_at: null,
    });
    return;
  }

  if (session && session.generation === generation) return;

  if (!reconnectIsDue(config.id, generation)) return;

  if (
    config.provider_status === 'error' &&
    !requiresClear &&
    !(await hasRegisteredAuthState(config.session_storage_key))
  ) {
    return;
  }

  if (requiresClear) {
    await clearAuthState(config.session_storage_key);
    const accepted = await updateConfig(config.id, generation, {
      provider_session_clear_requested: false,
      provider_worker_heartbeat_at: new Date().toISOString(),
    });
    if (!accepted) return;
    config.provider_session_clear_requested = false;
  }

  try {
    await startSession(config);
  } catch (error) {
    logger.error(
      { error, accountId: config.account_id, generation },
      'failed to start session'
    );
    const retry = scheduleReconnect(config.id, generation);
    await updateConfig(config.id, generation, {
      provider_status: 'connecting',
      provider_qr_code: null,
      provider_qr_updated_at: null,
      provider_qr_expires_at: null,
      provider_last_error: `${error instanceof Error ? error.message : 'Falha ao iniciar sessao.'} Nova tentativa automatica em ${Math.ceil(retry.delayMs / 1000)} segundos.`,
      provider_worker_heartbeat_at: new Date().toISOString(),
      status: 'disconnected',
      connected_at: null,
    });
  }
}

async function main() {
  logger.info({ sessionRoot, appUrl, pollMs, inboundDelivery:'durable-v1',fabiDelivery:'human-resume-v2' }, 'DOMINA Mirror worker started');
  while (!shuttingDown) {
    startInboundPump();
    try {
      await reconcileSessions();
      await processOutboundJobs();
      await processGroupOutboundJobs();
      await processReadReceiptJobs();
      await processEventSalesJobs();
    } catch (error) {
      logger.error({ error }, 'session reconciliation failed');
    }
    if (!shuttingDown) {
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }
}

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'stopping DOMINA Mirror worker');
  await Promise.all(
    [...sessions.values()].map((session) =>
      stopRuntimeSession(session, 'restart', false)
    )
  );
  await Promise.allSettled([...inboundWrites]);
  logger.info('DOMINA Mirror worker stopped with credentials preserved');
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT').catch((error) => {
    logger.error({ error }, 'failed to stop worker cleanly');
    process.exit(1);
  });
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM').catch((error) => {
    logger.error({ error }, 'failed to stop worker cleanly');
    process.exit(1);
  });
});

void main().catch((error) => {
  logger.fatal({ error }, 'DOMINA Mirror worker failed');
  for (const session of sessions.values()) {
    session.stopped = true;
    cancelSessionTimers(session);
  }
  process.exit(1);
});
