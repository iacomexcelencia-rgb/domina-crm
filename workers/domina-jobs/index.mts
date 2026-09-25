import { randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import {
  runAutomationsForTrigger,
  type AutomationContext,
} from '../../src/lib/automations/engine';
import type { AutomationTriggerType } from '../../src/types';
import { buildConversationContext } from '../../src/lib/ai/context';
import {
  CONVERSATION_INSIGHT_SYSTEM_PROMPT,
  conversationSourceLastMessageAt,
  hasConversationText,
  parseConversationInsight,
} from '../../src/lib/ai/conversation-insights';
import { runManagedOpenAi } from '../../src/lib/ai/managed';
import { runManagedTranscription } from '../../src/lib/ai/managed-transcription';
import {
  buildCrmSnapshot,
  CRM_QUESTION_SYSTEM_PROMPT,
  MANAGER_SUMMARY_SYSTEM_PROMPT,
  snapshotMessage,
} from '../../src/lib/ai/crm-intelligence';
import {
  pushAppointmentToGoogle,
  syncGoogleConnection,
} from '../../src/lib/integrations/google/sync';
import {
  pushAppointmentToMicrosoft,
  syncMicrosoftConnection,
} from '../../src/lib/integrations/microsoft/sync';

const enabled = process.env.DOMINA_JOBS_WORKER_ENABLED === 'true';
if (!enabled) {
  console.log(
    '[domina-jobs] disabled; set DOMINA_JOBS_WORKER_ENABLED=true to start'
  );
  process.exit(0);
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceRoleKey) {
  throw new Error(
    'NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required'
  );
}

const workerId =
  process.env.DOMINA_JOBS_WORKER_ID || `domina-jobs-${randomUUID()}`;
const runOnce = process.env.DOMINA_JOBS_RUN_ONCE === 'true';
const pollIntervalMs = Math.max(
  500,
  Number(process.env.DOMINA_JOBS_POLL_INTERVAL_MS || 2_000)
);
const db = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  realtime: {
    // `ws` is runtime-compatible with the browser constructor expected by
    // Supabase, but its Node typings expose additional overloads.
    transport: WebSocket as unknown as typeof globalThis.WebSocket,
  },
});

interface BackgroundJob {
  id: string;
  account_id: string;
  feature_key: string;
  job_type: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
}

let stopping = false;
let lastSalesScanAt = 0;
let lastDailySummaryScanAt = 0;
let lastGoogleSyncScanAt = 0;
let lastMicrosoftSyncScanAt = 0;
process.on('SIGTERM', () => {
  stopping = true;
});
process.on('SIGINT', () => {
  stopping = true;
});

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function accountCanRun(job: BackgroundJob) {
  const { data, error } = await db.rpc('account_has_feature', {
    target_account_id: job.account_id,
    target_feature_key: job.feature_key,
  });
  if (error) throw new Error(`capability check failed: ${error.message}`);
  return data === true;
}

async function complete(job: BackgroundJob) {
  const { error } = await db
    .from('background_jobs')
    .update({
      status: 'completed',
      completed_at: new Date().toISOString(),
      locked_at: null,
      locked_by: null,
      last_error: null,
    })
    .eq('id', job.id)
    .eq('locked_by', workerId);
  if (error) throw new Error(`complete failed: ${error.message}`);
}

async function fail(job: BackgroundJob, reason: string) {
  const retry = job.attempts < job.max_attempts;
  const retryAt = new Date(
    Date.now() + Math.min(60_000, 2 ** Math.max(1, job.attempts) * 1_000)
  ).toISOString();
  const { error } = await db
    .from('background_jobs')
    .update({
      status: retry ? 'queued' : 'failed',
      available_at: retry ? retryAt : new Date().toISOString(),
      locked_at: null,
      locked_by: null,
      last_error: reason.slice(0, 2_000),
    })
    .eq('id', job.id)
    .eq('locked_by', workerId);
  if (error) console.error('[domina-jobs] failed to record job failure', error);
}

async function markAiArtifactFailed(job: BackgroundJob, reason: string) {
  const mapping: Record<string, { table: string; payloadKey: string }> = {
    ai_audio_transcription: {
      table: 'ai_audio_transcriptions',
      payloadKey: 'transcription_id',
    },
    ai_manager_daily_summary: {
      table: 'ai_manager_daily_summaries',
      payloadKey: 'summary_id',
    },
    ai_crm_question: { table: 'ai_crm_questions', payloadKey: 'question_id' },
  };
  const target = mapping[job.job_type];
  if (!target) return;
  const id = job.payload[target.payloadKey];
  if (typeof id !== 'string') return;
  const terminal = job.attempts >= job.max_attempts;
  const { error } = await db
    .from(target.table)
    .update({
      status: terminal ? 'failed' : 'queued',
      error_code: reason.slice(0, 200),
    })
    .eq('id', id)
    .eq('account_id', job.account_id);
  if (error) {
    console.error('[domina-jobs] failed to update AI artifact', error);
  }
}

function audioDurationHint(payload: unknown, depth = 0): number | null {
  if (!payload || typeof payload !== 'object' || depth > 4) return null;
  for (const [key, value] of Object.entries(
    payload as Record<string, unknown>
  )) {
    if (
      ['seconds', 'duration', 'duration_seconds', 'durationSeconds'].includes(
        key
      ) &&
      Number.isFinite(Number(value)) &&
      Number(value) > 0
    ) {
      return Math.min(7_200, Number(value));
    }
    const nested = audioDurationHint(value, depth + 1);
    if (nested) return nested;
  }
  return null;
}

async function managedPolicyEnabled(accountId: string) {
  const { data, error } = await db
    .from('ai_account_policies')
    .select('managed_ai_enabled')
    .eq('account_id', accountId)
    .single();
  if (error) throw error;
  return data.managed_ai_enabled === true;
}

async function processJob(job: BackgroundJob) {
  if (!(await accountCanRun(job))) {
    await fail(job, `Feature ${job.feature_key} is disabled for the account`);
    return;
  }

  // Health checks remain useful for deploy probes without invoking a product.
  if (job.job_type === 'health_check') {
    await complete(job);
    return;
  }

  if (job.job_type === 'automation_trigger') {
    const triggerType = job.payload.trigger_type;
    if (typeof triggerType !== 'string') {
      await fail(job, 'automation_trigger payload is missing trigger_type');
      return;
    }
    await runAutomationsForTrigger({
      accountId: job.account_id,
      triggerType: triggerType as AutomationTriggerType,
      contactId:
        typeof job.payload.contact_id === 'string'
          ? job.payload.contact_id
          : null,
      context:
        job.payload.context && typeof job.payload.context === 'object'
          ? (job.payload.context as AutomationContext)
          : undefined,
    });
    await complete(job);
    return;
  }

  if (job.job_type === 'google_calendar_push') {
    const appointmentId = job.payload.appointment_id;
    const userId = job.payload.user_id;
    const action = job.payload.action;
    if (
      typeof appointmentId !== 'string' ||
      typeof userId !== 'string' ||
      (action !== 'upsert' && action !== 'delete')
    ) {
      await fail(job, 'google_calendar_push payload is incomplete');
      return;
    }
    await pushAppointmentToGoogle({
      db,
      accountId: job.account_id,
      appointmentId,
      userId,
      action,
    });
    await complete(job);
    return;
  }

  if (job.job_type === 'google_sync') {
    const calendarLinkId = job.payload.calendar_link_id;
    if (typeof calendarLinkId !== 'string') {
      await fail(job, 'google_sync payload is missing calendar_link_id');
      return;
    }
    await syncGoogleConnection({
      db,
      accountId: job.account_id,
      calendarLinkId,
    });
    await complete(job);
    return;
  }

  if (job.job_type === 'microsoft_calendar_push') {
    const appointmentId = job.payload.appointment_id;
    const userId = job.payload.user_id;
    const action = job.payload.action;
    if (
      typeof appointmentId !== 'string' ||
      typeof userId !== 'string' ||
      (action !== 'upsert' && action !== 'delete')
    ) {
      await fail(job, 'microsoft_calendar_push payload is incomplete');
      return;
    }
    await pushAppointmentToMicrosoft({
      db,
      accountId: job.account_id,
      appointmentId,
      userId,
      action,
    });
    await complete(job);
    return;
  }

  if (job.job_type === 'microsoft_sync') {
    const calendarLinkId = job.payload.calendar_link_id;
    if (typeof calendarLinkId !== 'string') {
      await fail(job, 'microsoft_sync payload is missing calendar_link_id');
      return;
    }
    await syncMicrosoftConnection({
      db,
      accountId: job.account_id,
      calendarLinkId,
    });
    await complete(job);
    return;
  }

  if (job.job_type === 'ai_conversation_summary') {
    const conversationId = job.payload.conversation_id;
    if (typeof conversationId !== 'string') {
      await fail(
        job,
        'ai_conversation_summary payload is missing conversation_id'
      );
      return;
    }

    const { data: conversation, error: conversationError } = await db
      .from('conversations')
      .select('id, account_id, last_message_at, ai_disabled')
      .eq('id', conversationId)
      .eq('account_id', job.account_id)
      .maybeSingle();
    if (conversationError) throw conversationError;
    if (!conversation) {
      await fail(job, 'Conversation does not belong to the job account');
      return;
    }
    if (conversation.ai_disabled) {
      await fail(job, 'AI is disabled for this conversation');
      return;
    }

    const messages = await buildConversationContext(db, conversationId, 80);
    if (!hasConversationText(messages)) {
      await fail(job, 'Conversation has no text to summarize');
      return;
    }

    const model = process.env.DOMINA_AI_SUMMARY_MODEL || 'gpt-5.4-mini';
    const generation = await runManagedOpenAi({
      db,
      accountId: job.account_id,
      requestKey: `background-job:${job.id}`,
      purpose: 'conversation_summary',
      model,
      systemPrompt: CONVERSATION_INSIGHT_SYSTEM_PROMPT,
      messages,
      conversationId,
      backgroundJobId: job.id,
      maxOutputTokens: 800,
      metadata: { source: 'domina_jobs' },
    });
    const insight = parseConversationInsight(generation.text);
    const { data: savedInsight, error: insightError } = await db
      .from('ai_conversation_insights')
      .upsert(
        {
          account_id: job.account_id,
          conversation_id: conversationId,
          usage_id: generation.usageId,
          summary: insight.summary,
          sentiment: insight.sentiment,
          risk_level: insight.riskLevel,
          qualification_score: insight.qualificationScore,
          extracted_fields: insight.extractedFields,
          suggested_next_task: insight.suggestedNextTask,
          suggested_stage: insight.suggestedStage,
          source_last_message_at: conversationSourceLastMessageAt(
            job.payload.source_last_message_at ?? conversation.last_message_at
          ),
          model,
        },
        { onConflict: 'account_id,conversation_id' }
      )
      .select('id')
      .single();
    if (insightError) throw insightError;
    const { error: actionError } = await db.rpc(
      'apply_ai_conversation_actions',
      {
        target_insight_id: savedInsight.id,
        target_idempotency_prefix: `conversation-insight:${generation.usageId}`,
      }
    );
    if (actionError) throw actionError;
    await complete(job);
    return;
  }

  if (job.job_type === 'ai_audio_transcription') {
    const transcriptionId = job.payload.transcription_id;
    const messageId = job.payload.message_id;
    if (typeof transcriptionId !== 'string' || typeof messageId !== 'string') {
      await fail(job, 'audio transcription payload is incomplete');
      return;
    }
    if (!(await managedPolicyEnabled(job.account_id))) {
      await fail(job, 'Managed AI policy is disabled');
      return;
    }

    const { data: message, error: messageError } = await db
      .from('messages')
      .select(
        'id,conversation_id,content_type,media_storage_path,media_mime_type,media_filename,provider_payload,conversation:conversations!inner(account_id,ai_disabled)'
      )
      .eq('id', messageId)
      .eq('conversation.account_id', job.account_id)
      .maybeSingle();
    if (messageError) throw messageError;
    const joinedConversation = Array.isArray(message?.conversation)
      ? message.conversation[0]
      : message?.conversation;
    if (!message || !joinedConversation || message.content_type !== 'audio') {
      await fail(job, 'Audio message does not belong to the job account');
      return;
    }
    if (joinedConversation.ai_disabled || !message.media_storage_path) {
      await fail(
        job,
        'Audio is unavailable or AI is disabled for the conversation'
      );
      return;
    }

    await db
      .from('ai_audio_transcriptions')
      .update({ status: 'processing', error_code: null })
      .eq('id', transcriptionId)
      .eq('account_id', job.account_id);
    const { data: audio, error: audioError } = await db.storage
      .from('whatsapp-mirror-media')
      .download(message.media_storage_path);
    if (audioError || !audio)
      throw audioError ?? new Error('Audio download failed');

    const model = process.env.DOMINA_AI_TRANSCRIPTION_MODEL || 'gpt-transcribe';
    const result = await runManagedTranscription({
      db,
      accountId: job.account_id,
      requestKey: `background-job:${job.id}`,
      model,
      audio,
      filename: message.media_filename || `${message.id}.ogg`,
      durationHintSeconds: audioDurationHint(message.provider_payload),
      conversationId: message.conversation_id,
      backgroundJobId: job.id,
    });
    const { error: updateError } = await db
      .from('ai_audio_transcriptions')
      .update({
        status: 'completed',
        transcript: result.text,
        language: result.language,
        duration_seconds: result.audioSeconds,
        model,
        usage_id: result.usageId,
        completed_at: new Date().toISOString(),
      })
      .eq('id', transcriptionId)
      .eq('account_id', job.account_id);
    if (updateError) throw updateError;
    await complete(job);
    return;
  }

  if (job.job_type === 'ai_manager_daily_summary') {
    const summaryId = job.payload.summary_id;
    if (typeof summaryId !== 'string') {
      await fail(job, 'daily summary payload is missing summary_id');
      return;
    }
    const snapshot = await buildCrmSnapshot(db, job.account_id);
    await db
      .from('ai_manager_daily_summaries')
      .update({ status: 'processing', metrics: snapshot, error_code: null })
      .eq('id', summaryId)
      .eq('account_id', job.account_id);
    const model = process.env.DOMINA_AI_SUMMARY_MODEL || 'gpt-5.4-mini';
    const generation = await runManagedOpenAi({
      db,
      accountId: job.account_id,
      requestKey: `background-job:${job.id}`,
      purpose: 'manager_daily_summary',
      model,
      systemPrompt: MANAGER_SUMMARY_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: snapshotMessage(snapshot) }],
      backgroundJobId: job.id,
      maxOutputTokens: 700,
      metadata: { source: 'domina_jobs', summary_id: summaryId },
    });
    const { error: updateError } = await db
      .from('ai_manager_daily_summaries')
      .update({
        status: 'completed',
        summary: generation.text,
        usage_id: generation.usageId,
        model,
        completed_at: new Date().toISOString(),
      })
      .eq('id', summaryId)
      .eq('account_id', job.account_id);
    if (updateError) throw updateError;
    await complete(job);
    return;
  }

  if (job.job_type === 'ai_crm_question') {
    const questionId = job.payload.question_id;
    if (typeof questionId !== 'string') {
      await fail(job, 'CRM question payload is missing question_id');
      return;
    }
    const { data: question, error: questionError } = await db
      .from('ai_crm_questions')
      .select('question')
      .eq('id', questionId)
      .eq('account_id', job.account_id)
      .single();
    if (questionError) throw questionError;
    const snapshot = await buildCrmSnapshot(db, job.account_id);
    await db
      .from('ai_crm_questions')
      .update({ status: 'processing', error_code: null })
      .eq('id', questionId);
    const model = process.env.DOMINA_AI_QUESTION_MODEL || 'gpt-5.4-mini';
    const generation = await runManagedOpenAi({
      db,
      accountId: job.account_id,
      requestKey: `background-job:${job.id}`,
      purpose: 'crm_question',
      model,
      systemPrompt: CRM_QUESTION_SYSTEM_PROMPT,
      messages: [
        { role: 'user', content: snapshotMessage(snapshot) },
        { role: 'user', content: `PERGUNTA DO GESTOR:\n${question.question}` },
      ],
      backgroundJobId: job.id,
      maxOutputTokens: 800,
      metadata: { source: 'domina_jobs', question_id: questionId },
    });
    const { error: updateError } = await db
      .from('ai_crm_questions')
      .update({
        status: 'completed',
        answer: generation.text,
        usage_id: generation.usageId,
        model,
        completed_at: new Date().toISOString(),
      })
      .eq('id', questionId)
      .eq('account_id', job.account_id);
    if (updateError) throw updateError;
    await complete(job);
    return;
  }

  await fail(job, `Unknown job type: ${job.job_type}`);
}

async function drainOnce() {
  if (Date.now() - lastGoogleSyncScanAt >= 5 * 60_000) {
    lastGoogleSyncScanAt = Date.now();
    const { error: googleSyncError } = await db.rpc(
      'enqueue_due_google_sync_jobs'
    );
    if (googleSyncError) {
      console.warn(
        '[domina-jobs] Google sync scan skipped',
        googleSyncError.message
      );
    }
  }

  if (Date.now() - lastMicrosoftSyncScanAt >= 5 * 60_000) {
    lastMicrosoftSyncScanAt = Date.now();
    const { error: microsoftSyncError } = await db.rpc(
      'enqueue_due_microsoft_sync_jobs'
    );
    if (microsoftSyncError) {
      console.warn(
        '[domina-jobs] Microsoft sync scan skipped',
        microsoftSyncError.message
      );
    }
  }

  if (Date.now() - lastSalesScanAt >= 60_000) {
    lastSalesScanAt = Date.now();
    const { error: enqueueError } = await db.rpc(
      'enqueue_due_sales_automation_jobs'
    );
    if (enqueueError) {
      console.warn(
        '[domina-jobs] sales automation scan skipped',
        enqueueError.message
      );
    }
  }

  if (Date.now() - lastDailySummaryScanAt >= 15 * 60_000) {
    lastDailySummaryScanAt = Date.now();
    const { error: summaryError } = await db.rpc(
      'enqueue_due_ai_daily_summary_jobs'
    );
    if (summaryError) {
      console.warn(
        '[domina-jobs] daily AI summary scan skipped',
        summaryError.message
      );
    }
  }

  const { data, error } = await db.rpc('claim_background_jobs', {
    worker_id: workerId,
    batch_size: 10,
  });
  if (error) throw new Error(`claim failed: ${error.message}`);

  for (const job of (data ?? []) as BackgroundJob[]) {
    try {
      await processJob(job);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error('[domina-jobs] job failed', { jobId: job.id, reason });
      await markAiArtifactFailed(job, reason);
      await fail(job, reason);
    }
  }
}

console.log('[domina-jobs] started', { workerId, pollIntervalMs });
while (!stopping) {
  try {
    await drainOnce();
  } catch (error) {
    console.error(
      '[domina-jobs] drain failed',
      error instanceof Error ? error.message : error
    );
  }
  if (runOnce) break;
  if (!stopping) await wait(pollIntervalMs);
}
console.log('[domina-jobs] stopped');
