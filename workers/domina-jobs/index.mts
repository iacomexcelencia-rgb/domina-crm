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

  if (job.job_type === 'ai_conversation_summary') {
    const conversationId = job.payload.conversation_id;
    if (typeof conversationId !== 'string') {
      await fail(job, 'ai_conversation_summary payload is missing conversation_id');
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
    const { error: insightError } = await db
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
      );
    if (insightError) throw insightError;
    await complete(job);
    return;
  }

  await fail(job, `Unknown job type: ${job.job_type}`);
}

async function drainOnce() {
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
