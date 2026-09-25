import { randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';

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
const pollIntervalMs = Math.max(
  500,
  Number(process.env.DOMINA_JOBS_POLL_INTERVAL_MS || 2_000)
);
const db = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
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

  // Stage 0 deliberately has no product job handlers. Each roadmap part
  // registers its own handler only after its migration and gate are approved.
  if (job.job_type === 'health_check') {
    await complete(job);
    return;
  }

  await fail(job, `Unknown job type: ${job.job_type}`);
}

async function drainOnce() {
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
  if (!stopping) await wait(pollIntervalMs);
}
console.log('[domina-jobs] stopped');
